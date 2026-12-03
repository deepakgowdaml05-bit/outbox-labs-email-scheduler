import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.js';
import {
  addEmailEvent,
  getDb,
  getEmailById,
  getEmailEvents,
  getScheduledCountsByHourBucket,
  getStatusCounts,
  listEmails,
  type AttachmentPayload,
} from '../db.js';
import {
  computeScheduledTimestampsUtc,
  isValidEmail,
  parseRecipientList,
  type RecipientEntry,
} from '../pacing.js';
import { enqueueEmailJob, removeScheduledJob } from '../queue.js';
import { htmlToPlainText, makeSnippet, sanitizeEmailHtml } from '../sanitize.js';
import { getUserFromRequest } from './auth.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const attachmentSchema = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.string().min(1).max(120).default('application/octet-stream'),
  size: z.number().int().nonnegative(),
  contentBase64: z.string().optional(),
});

const recipientSchema = z.union([
  z.string().email(),
  z.object({
    email: z.string().email(),
    name: z.string().max(120).optional(),
  }),
]);

const scheduleEmailSchema = z.object({
  fromName: z.string().min(1).max(120).default('Oliver Brown'),
  fromEmail: z.string().email().default('oliver.brown@domain.io'),
  to: z.array(recipientSchema).min(1, 'At least one valid recipient is required').max(5000),
  subject: z.string().min(1, 'Subject is required').max(300),
  bodyHtml: z.string().min(1, 'Email body is required'),
  bodyText: z.string().optional(),
  scheduledAtUtc: z.string().datetime({ offset: true }).optional().nullable(),
  delayBetweenEmailsSec: z.coerce.number().min(0).max(86400).default(0),
  hourlyLimit: z.coerce.number().int().min(0).max(100000).default(0),
  attachments: z.array(attachmentSchema).max(10).default([]),
});

export interface QueueAdapter {
  enqueueEmailJob: typeof enqueueEmailJob;
  removeScheduledJob: typeof removeScheduledJob;
}

export function createEmailsRouter(queueAdapter: QueueAdapter = { enqueueEmailJob, removeScheduledJob }): Router {
  const r = Router();

  r.post('/parse-list', upload.single('file'), (req: Request, res: Response) => {
    let rawContent = '';
    let filename = 'list.txt';

    if (req.file) {
      rawContent = req.file.buffer.toString('utf-8');
      filename = req.file.originalname || 'list.txt';
    } else if (typeof req.body?.content === 'string') {
      rawContent = req.body.content;
      filename = typeof req.body?.filename === 'string' ? req.body.filename : 'list.txt';
    } else {
      res.status(400).json({ error: 'Provide a file upload or content string' });
      return;
    }

    const parsed = parseRecipientList(rawContent, filename);
    res.json(parsed);
  });

  r.post('/schedule', async (req: Request, res: Response) => {
    const parsed = scheduleEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed',
        details: parsed.error.flatten(),
      });
      return;
    }

    const data = parsed.data;
    const db = getDb();
    const user = getUserFromRequest(req);

    // Deduplicate recipients case-insensitively while preserving order
    const seen = new Set<string>();
    const recipients: RecipientEntry[] = [];
    for (const entry of data.to) {
      const email = (typeof entry === 'string' ? entry : entry.email).trim().toLowerCase();
      const name = typeof entry === 'string' ? undefined : entry.name?.trim();
      if (isValidEmail(email) && !seen.has(email)) {
        seen.add(email);
        recipients.push({ email, ...(name ? { name } : {}) });
      }
    }

    if (recipients.length === 0) {
      res.status(400).json({ error: 'No valid recipient email addresses provided' });
      return;
    }

    const nowMs = Date.now();
    const startUtcDate = data.scheduledAtUtc ? new Date(data.scheduledAtUtc) : new Date(nowMs);
    if (Number.isNaN(startUtcDate.getTime())) {
      res.status(400).json({ error: 'Invalid scheduledAtUtc timestamp' });
      return;
    }

    const cleanHtml = sanitizeEmailHtml(data.bodyHtml);
    const plainText = (data.bodyText && data.bodyText.trim()) || htmlToPlainText(cleanHtml);
    const snippet = makeSnippet(plainText);

    const existingCounts = getScheduledCountsByHourBucket(
      db,
      data.fromEmail,
      new Date(Math.floor(Math.max(nowMs, startUtcDate.getTime()) / 3_600_000) * 3_600_000).toISOString()
    );

    const slots = computeScheduledTimestampsUtc({
      startTimeUtc: startUtcDate,
      nowMs,
      recipientCount: recipients.length,
      delayBetweenEmailsSec: data.delayBetweenEmailsSec,
      hourlyLimit: data.hourlyLimit,
      existingCountsByHourBucket: existingCounts,
    });

    const campaignId = `cmp-${crypto.randomUUID()}`;
    const nowIso = new Date(nowMs).toISOString();
    const attachmentsJson = JSON.stringify(data.attachments as AttachmentPayload[]);

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO campaigns (
          id, user_id, sender_name, sender_email, subject, body_html, body_text,
          delay_between_emails_sec, hourly_limit, scheduled_start_utc, total_recipients, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        campaignId,
        user?.id ?? null,
        data.fromName,
        data.fromEmail,
        data.subject,
        cleanHtml,
        plainText,
        Math.round(data.delayBetweenEmailsSec),
        data.hourlyLimit,
        startUtcDate.toISOString(),
        recipients.length,
        nowIso
      );

      const insertEmailStmt = db.prepare(`
        INSERT INTO emails (
          id, campaign_id, user_id, from_name, from_email, to_email, to_name,
          subject, body_html, body_text, snippet, attachments_json,
          status, is_starred, scheduled_for_utc, sent_at_utc,
          delay_between_emails_sec, hourly_limit, bullmq_job_id,
          attempts, max_attempts, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, ?, NULL, ?, ?, ?, 0, ?, ?, ?)
      `);

      const createdRecords: Array<{
        id: string;
        toEmail: string;
        scheduledForUtc: string;
        delayMs: number;
      }> = [];

      for (let i = 0; i < recipients.length; i += 1) {
        const recipient = recipients[i];
        const slot = slots[i];
        const emailId = `eml-${crypto.randomUUID()}`;
        const jobId = `email-${emailId}`;

        insertEmailStmt.run(
          emailId,
          campaignId,
          user?.id ?? null,
          data.fromName,
          data.fromEmail,
          recipient.email,
          recipient.name ?? null,
          data.subject,
          cleanHtml,
          plainText,
          snippet,
          attachmentsJson,
          slot.scheduledForUtcIso,
          Math.round(data.delayBetweenEmailsSec),
          data.hourlyLimit,
          jobId,
          config.worker.maxAttempts,
          nowIso,
          nowIso
        );

        addEmailEvent(
          db,
          emailId,
          'scheduled',
          `Scheduled for ${slot.scheduledForUtcIso} (delay=${slot.delayMs}ms, spacing=${data.delayBetweenEmailsSec}s, hourlyLimit=${data.hourlyLimit || 'unlimited'})`,
          0
        );

        createdRecords.push({
          id: emailId,
          toEmail: recipient.email,
          scheduledForUtc: slot.scheduledForUtcIso,
          delayMs: slot.delayMs,
        });
      }

      db.exec('COMMIT');

      // Enqueue BullMQ delayed jobs after DB commit so workers always find the committed row
      const enqueueFailures: Array<{ id: string; error: string }> = [];
      for (let i = 0; i < createdRecords.length; i += 1) {
        const rec = createdRecords[i];
        const slot = slots[i];
        try {
          const enqueuedJobId = await queueAdapter.enqueueEmailJob({
            emailId: rec.id,
            campaignId,
            fromEmail: data.fromEmail,
            scheduledForUtcMs: slot.scheduledForUtcMs,
            hourlyLimit: data.hourlyLimit,
            delayBetweenEmailsSec: Math.round(data.delayBetweenEmailsSec),
          });
          db.prepare('UPDATE emails SET bullmq_job_id = ? WHERE id = ?').run(enqueuedJobId, rec.id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          enqueueFailures.push({ id: rec.id, error: msg });
          db.prepare(`
            UPDATE emails
            SET status = 'failed',
                last_error = ?,
                updated_at = ?
            WHERE id = ?
          `).run(`Queue enqueue error: ${msg}`, new Date().toISOString(), rec.id);
          addEmailEvent(db, rec.id, 'failed', `Failed to enqueue BullMQ job: ${msg}`, 0);
        }
      }

      if (enqueueFailures.length === createdRecords.length) {
        res.status(503).json({
          error: 'Redis/BullMQ queue is unavailable. Records were marked failed and can be retried once Redis is running.',
          campaignId,
          failures: enqueueFailures,
        });
        return;
      }

      res.status(201).json({
        campaignId,
        scheduledCount: createdRecords.length - enqueueFailures.length,
        failedToEnqueueCount: enqueueFailures.length,
        emails: createdRecords,
        counts: getStatusCounts(db),
      });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  });

  r.get('/', (req: Request, res: Response) => {
    const db = getDb();
    const status = typeof req.query.status === 'string' ? req.query.status : 'scheduled';
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const starred = req.query.starred === 'true' || req.query.starred === '1';
    const page = Number.parseInt(String(req.query.page ?? '1'), 10) || 1;
    const limit = Number.parseInt(String(req.query.limit ?? '25'), 10) || 25;

    const result = listEmails(db, { status, q, starred, page, limit });
    res.json(result);
  });

  r.get('/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const email = getEmailById(db, id);
    if (!email) {
      res.status(404).json({ error: 'Email not found' });
      return;
    }

    const events = getEmailEvents(db, email.id);
    res.json({
      email,
      events,
      retryInfo: {
        attempts: email.attempts,
        maxAttempts: email.maxAttempts,
        canRetry: email.status === 'failed' || email.status === 'cancelled',
        canCancel: email.status === 'scheduled' || email.status === 'retrying',
      },
    });
  });

  r.patch('/:id/star', (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const email = getEmailById(db, id);
    if (!email) {
      res.status(404).json({ error: 'Email not found' });
      return;
    }

    const nextStarred =
      typeof req.body?.isStarred === 'boolean' ? req.body.isStarred : !email.isStarred;
    const nowIso = new Date().toISOString();

    db.prepare('UPDATE emails SET is_starred = ?, updated_at = ? WHERE id = ?').run(
      nextStarred ? 1 : 0,
      nowIso,
      email.id
    );

    res.json({
      id: email.id,
      isStarred: nextStarred,
      counts: getStatusCounts(db),
    });
  });

  r.delete('/:id', async (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const email = getEmailById(db, id);
    if (!email) {
      res.status(404).json({ error: 'Email not found' });
      return;
    }

    if (email.status === 'sent') {
      res.status(409).json({ error: 'Sent emails cannot be cancelled' });
      return;
    }

    let removedFromQueue = false;
    try {
      removedFromQueue = await queueAdapter.removeScheduledJob(email.bullmqJobId);
    } catch {
      // Proceed to mark cancelled in DB even if job already expired
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE emails
      SET status = 'cancelled',
          updated_at = ?
      WHERE id = ?
    `).run(nowIso, email.id);

    addEmailEvent(
      db,
      email.id,
      'cancelled',
      removedFromQueue
        ? 'Cancelled by user and removed from BullMQ delayed queue'
        : 'Cancelled by user',
      email.attempts
    );

    res.json({
      id: email.id,
      status: 'cancelled',
      removedFromQueue,
      counts: getStatusCounts(db),
    });
  });

  r.post('/:id/retry', async (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const email = getEmailById(db, id);
    if (!email) {
      res.status(404).json({ error: 'Email not found' });
      return;
    }

    if (email.status === 'sent') {
      res.status(409).json({ error: 'Email has already been sent' });
      return;
    }

    const nowMs = Date.now();
    const targetIso = new Date(nowMs).toISOString();

    db.prepare(`
      UPDATE emails
      SET status = 'scheduled',
          scheduled_for_utc = ?,
          last_error = NULL,
          updated_at = ?
      WHERE id = ?
    `).run(targetIso, targetIso, email.id);

    try {
      // Remove any old failed job with same deterministic ID before re-adding
      try {
        await queueAdapter.removeScheduledJob(email.bullmqJobId);
      } catch {
        // ignore
      }

      const retryJobId = await queueAdapter.enqueueEmailJob({
        emailId: email.id,
        campaignId: email.campaignId,
        fromEmail: email.fromEmail,
        scheduledForUtcMs: nowMs,
        hourlyLimit: email.hourlyLimit,
        delayBetweenEmailsSec: email.delayBetweenEmailsSec,
      });

      db.prepare('UPDATE emails SET bullmq_job_id = ? WHERE id = ?').run(retryJobId, email.id);
      addEmailEvent(db, email.id, 'scheduled', 'Manually retried by user and re-queued in BullMQ', email.attempts);

      res.json({
        id: email.id,
        status: 'scheduled',
        bullmqJobId: retryJobId,
        counts: getStatusCounts(db),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      db.prepare(`
        UPDATE emails
        SET status = 'failed',
            last_error = ?,
            updated_at = ?
        WHERE id = ?
      `).run(msg, new Date().toISOString(), email.id);
      res.status(503).json({ error: `Unable to re-queue email: ${msg}` });
    }
  });

  return r;
}

export default createEmailsRouter();
