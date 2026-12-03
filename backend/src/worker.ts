import { DelayedError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { config } from './config.js';
import { addEmailEvent, getDb, getEmailById } from './db.js';
import { sendViaEthereal } from './mailer.js';
import { EMAIL_QUEUE_NAME, type EmailJobPayload } from './queue.js';
import { createRedisConnection } from './redis.js';

const HOUR_MS = 3_600_000;

export interface ProcessEmailDeps {
  redis?: Pick<Redis, 'incr' | 'expire' | 'decr' | 'get' | 'set'>;
  sendMail?: typeof sendViaEthereal;
}

/**
 * Processes a single BullMQ email job: enforces sender hourly limits, updates status transitions,
 * sends via Ethereal SMTP, and persists preview URL, message ID, and audit events.
 */
export async function processEmailJob(
  job: Pick<Job<EmailJobPayload>, 'id' | 'data' | 'attemptsMade' | 'opts' | 'moveToDelayed'>,
  token?: string,
  deps: ProcessEmailDeps = {}
): Promise<{ messageId: string; previewUrl: string | null }> {
  const db = getDb();
  const { emailId, fromEmail, hourlyLimit, delayBetweenEmailsSec } = job.data;
  const email = getEmailById(db, emailId);

  if (!email) {
    throw new Error(`Email record ${emailId} not found in database`);
  }

  if (email.status === 'cancelled') {
    return { messageId: email.messageId ?? 'cancelled', previewUrl: email.previewUrl };
  }

  if (email.status === 'sent') {
    return { messageId: email.messageId ?? 'already-sent', previewUrl: email.previewUrl };
  }

  const attemptNumber = (job.attemptsMade ?? 0) + 1;
  const maxAttempts = Number(job.opts?.attempts ?? config.worker.maxAttempts);

  // Guard hourly limit using an atomic Redis bucket counter per sender and UTC hour
  if (hourlyLimit > 0 && deps.redis) {
    const nowMs = Date.now();
    const hourBucket = Math.floor(nowMs / HOUR_MS);
    const rateKey = `outbox:hourly:${fromEmail.toLowerCase()}:${hourBucket}`;
    const count = await deps.redis.incr(rateKey);
    if (count === 1) {
      await deps.redis.expire(rateKey, 3700);
    }
    if (count > hourlyLimit) {
      await deps.redis.decr(rateKey);
      const nextHourMs = (hourBucket + 1) * HOUR_MS + 50;
      const nextHourIso = new Date(nextHourMs).toISOString();

      db.prepare(`
        UPDATE emails
        SET status = 'scheduled',
            scheduled_for_utc = ?,
            updated_at = ?
        WHERE id = ?
      `).run(nextHourIso, new Date().toISOString(), emailId);

      addEmailEvent(
        db,
        emailId,
        'delayed_rate_limit',
        `Hourly limit (${hourlyLimit}/hr) reached for ${fromEmail}; moved to next UTC window ${nextHourIso}`,
        attemptNumber
      );

      await job.moveToDelayed(nextHourMs, token);
      throw new DelayedError();
    }
  }

  // Enforce minimum per-sender spacing in Redis if multiple batches overlap
  if (delayBetweenEmailsSec > 0 && deps.redis) {
    const spacingKey = `outbox:last_sent:${fromEmail.toLowerCase()}`;
    const lastSentRaw = await deps.redis.get(spacingKey);
    const nowMs = Date.now();
    if (lastSentRaw) {
      const lastSentMs = Number.parseInt(lastSentRaw, 10);
      const minNextMs = lastSentMs + delayBetweenEmailsSec * 1000;
      if (Number.isFinite(lastSentMs) && nowMs < minNextMs) {
        const nextAllowedIso = new Date(minNextMs).toISOString();
        db.prepare(`
          UPDATE emails
          SET status = 'scheduled',
              scheduled_for_utc = ?,
              updated_at = ?
          WHERE id = ?
        `).run(nextAllowedIso, new Date().toISOString(), emailId);

        addEmailEvent(
          db,
          emailId,
          'delayed_spacing',
          `Spacing delay (${delayBetweenEmailsSec}s) active for ${fromEmail}; rescheduled to ${nextAllowedIso}`,
          attemptNumber
        );

        await job.moveToDelayed(minNextMs, token);
        throw new DelayedError();
      }
    }
    await deps.redis.set(spacingKey, String(nowMs), 'EX', Math.max(60, delayBetweenEmailsSec * 2));
  }

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE emails
    SET status = 'processing',
        attempts = ?,
        max_attempts = ?,
        updated_at = ?
    WHERE id = ?
  `).run(attemptNumber, maxAttempts, nowIso, emailId);

  addEmailEvent(db, emailId, 'processing', `Worker started delivery attempt ${attemptNumber}/${maxAttempts}`, attemptNumber);

  try {
    const sendFn = deps.sendMail ?? sendViaEthereal;
    const result = await sendFn({
      fromName: email.fromName,
      fromEmail: email.fromEmail,
      toEmail: email.toEmail,
      toName: email.toName,
      subject: email.subject,
      html: email.bodyHtml,
      text: email.bodyText,
      attachments: email.attachments,
    });

    const sentAtIso = new Date().toISOString();
    db.prepare(`
      UPDATE emails
      SET status = 'sent',
          sent_at_utc = ?,
          message_id = ?,
          preview_url = ?,
          last_error = NULL,
          updated_at = ?
      WHERE id = ?
    `).run(sentAtIso, result.messageId, result.previewUrl, sentAtIso, emailId);

    addEmailEvent(
      db,
      emailId,
      'sent',
      `Delivered via Ethereal (${result.etherealUser}). Message-ID: ${result.messageId}`,
      attemptNumber
    );

    return {
      messageId: result.messageId,
      previewUrl: result.previewUrl,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const willRetry = attemptNumber < maxAttempts;
    const nextStatus = willRetry ? 'retrying' : 'failed';
    const failIso = new Date().toISOString();

    db.prepare(`
      UPDATE emails
      SET status = ?,
          last_error = ?,
          updated_at = ?
      WHERE id = ?
    `).run(nextStatus, errorMessage, failIso, emailId);

    addEmailEvent(
      db,
      emailId,
      nextStatus,
      willRetry
        ? `Attempt ${attemptNumber} failed (${errorMessage}); queued for exponential backoff retry`
        : `Final attempt ${attemptNumber} failed: ${errorMessage}`,
      attemptNumber
    );

    throw err;
  }
}

export function startWorkerProcess(): {
  worker: Worker<EmailJobPayload>;
  shutdown: () => Promise<void>;
} {
  const db = getDb();

  // Recover any records stuck in 'processing' from a hard crash before BullMQ re-processes them
  const recovered = db
    .prepare(`
      UPDATE emails
      SET status = 'retrying',
          updated_at = ?
      WHERE status = 'processing'
    `)
    .run(new Date().toISOString());

  if (Number(recovered.changes ?? 0) > 0) {
    console.log(`[worker] Recovered ${recovered.changes} interrupted 'processing' email record(s)`);
  }

  const workerConnection = createRedisConnection('worker');
  const rateLimitRedis = createRedisConnection('worker-ratelimit');

  const worker = new Worker<EmailJobPayload>(
    EMAIL_QUEUE_NAME,
    async (job, token) => {
      return processEmailJob(job, token, { redis: rateLimitRedis });
    },
    {
      connection: workerConnection,
      concurrency: config.worker.concurrency,
      limiter: {
        max: config.worker.rateLimitMax,
        duration: config.worker.rateLimitDurationMs,
      },
    }
  );

  worker.on('ready', () => {
    console.log(
      `[worker] BullMQ worker listening on "${EMAIL_QUEUE_NAME}" (concurrency=${config.worker.concurrency})`
    );
  });

  worker.on('completed', (job, result) => {
    console.log(`[worker] Job ${job.id} sent -> ${result?.previewUrl ?? result?.messageId}`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[worker] Job ${job?.id ?? 'unknown'} failed:`, err.message);
  });

  worker.on('error', (err) => {
    console.error('[worker] Worker error:', err.message);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('[worker] Graceful shutdown initiated...');
    await worker.close();
    await rateLimitRedis.quit();
    await workerConnection.quit();
    console.log('[worker] Shutdown complete.');
  };

  return { worker, shutdown };
}

const isEntryPoint =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isEntryPoint) {
  const { shutdown } = startWorkerProcess();

  process.on('SIGTERM', () => {
    void shutdown().then(() => process.exit(0));
  });
  process.on('SIGINT', () => {
    void shutdown().then(() => process.exit(0));
  });
}
