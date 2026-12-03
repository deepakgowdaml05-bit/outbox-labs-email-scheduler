import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DelayedError } from 'bullmq';
import { closeDatabase, initDatabase } from '../db.js';
import { computeScheduledTimestampsUtc, parseRecipientList } from '../pacing.js';
import { createApp } from '../app.js';
import { processEmailJob } from '../worker.js';

describe('UTC pacing & hourly limit scheduler', () => {
  it('applies delayBetweenEmailsSec spacing accurately in UTC', () => {
    const nowMs = Date.UTC(2026, 11, 2, 10, 0, 0);
    const startUtc = new Date(nowMs + 60_000);

    const slots = computeScheduledTimestampsUtc({
      startTimeUtc: startUtc,
      nowMs,
      recipientCount: 3,
      delayBetweenEmailsSec: 15,
      hourlyLimit: 0,
    });

    expect(slots).toHaveLength(3);
    expect(slots[0].delayMs).toBe(60_000);
    expect(slots[1].delayMs).toBe(75_000);
    expect(slots[2].delayMs).toBe(90_000);
    expect(slots[2].scheduledForUtcIso).toBe(new Date(nowMs + 90_000).toISOString());
  });

  it('spills emails exceeding hourlyLimit into the next UTC hour bucket', () => {
    const startMs = Date.UTC(2026, 11, 2, 10, 50, 0);
    const slots = computeScheduledTimestampsUtc({
      startTimeUtc: new Date(startMs),
      nowMs: startMs - 10_000,
      recipientCount: 5,
      delayBetweenEmailsSec: 10,
      hourlyLimit: 2,
      existingCountsByHourBucket: new Map([[Math.floor(startMs / 3_600_000), 1]]),
    });

    // Hour 10 already has 1 email, limit is 2 -> slot 0 stays in hour 10
    expect(new Date(slots[0].scheduledForUtcMs).getUTCHours()).toBe(10);
    // Slots 1 and 2 spill into hour 11:00:00 and 11:00:10
    expect(new Date(slots[1].scheduledForUtcMs).getUTCHours()).toBe(11);
    expect(slots[1].scheduledForUtcMs).toBe(Date.UTC(2026, 11, 2, 11, 0, 0));
    expect(slots[2].scheduledForUtcMs).toBe(Date.UTC(2026, 11, 2, 11, 0, 10));
    // Slots 3 and 4 spill into hour 12:00:00 and 12:00:10
    expect(new Date(slots[3].scheduledForUtcMs).getUTCHours()).toBe(12);
    expect(slots[4].scheduledForUtcMs).toBe(Date.UTC(2026, 11, 2, 12, 0, 10));
  });
});

describe('Recipient list parser (CSV / TXT / JSON)', () => {
  it('parses CSV with headers, quoted display names, deduplicates, and flags invalid entries', () => {
    const csv = [
      'name,email',
      '"Alice, A.",alice@example.com',
      'Bob Builder,BOB@example.com',
      'Duplicate Alice,alice@example.com',
      'Bad Entry,not-an-email',
    ].join('\n');

    const result = parseRecipientList(csv, 'leads.csv');
    expect(result.recipients).toEqual([
      { email: 'alice@example.com', name: 'Alice, A.' },
      { email: 'bob@example.com', name: 'Bob Builder' },
    ]);
    expect(result.duplicatesRemoved).toBe(1);
    expect(result.invalidEntries).toEqual(['not-an-email']);
  });

  it('parses TXT and JSON recipient lists', () => {
    const txt = 'one@acme.io, Two <two@acme.io>\nthree@acme.io';
    const txtParsed = parseRecipientList(txt, 'contacts.txt');
    expect(txtParsed.recipients.map((r) => r.email)).toEqual([
      'one@acme.io',
      'two@acme.io',
      'three@acme.io',
    ]);

    const json = JSON.stringify([
      { name: 'Dana', email: 'dana@acme.io' },
      'erin@acme.io',
    ]);
    const jsonParsed = parseRecipientList(json, 'contacts.json');
    expect(jsonParsed.recipients).toEqual([
      { email: 'dana@acme.io', name: 'Dana' },
      { email: 'erin@acme.io' },
    ]);
  });
});

describe('API scheduling + DB persistence + worker execution', () => {
  let tempDir: string;
  let serverUrl: string;
  let closeServer: () => Promise<void>;
  const enqueuedJobs: Array<{ emailId: string; scheduledForUtcMs: number }> = [];

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-test-'));
    const dbPath = path.join(tempDir, 'test.db');
    process.env.DATABASE_PATH = dbPath;
    initDatabase(dbPath);

    const app = createApp({
      queueAdapter: {
        async enqueueEmailJob(params) {
          enqueuedJobs.push({
            emailId: params.emailId,
            scheduledForUtcMs: params.scheduledForUtcMs,
          });
          return `email-${params.emailId}`;
        },
        async removeScheduledJob() {
          return true;
        },
      },
    });

    await new Promise<void>((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          serverUrl = `http://127.0.0.1:${addr.port}`;
        }
        closeServer = () =>
          new Promise<void>((res) => {
            server.close(() => res());
          });
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeServer?.();
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('schedules emails, lists them, processes delivery with Ethereal preview URL, and supports star/retry/cancel', async () => {
    const scheduleRes = await fetch(`${serverUrl}/api/emails/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromName: 'Oliver Brown',
        fromEmail: 'oliver.brown@domain.io',
        to: ['prospect1@example.com', 'prospect2@example.com'],
        subject: 'Outbox Launch Follow-up',
        bodyHtml: '<p>Hello from <strong>Outbox Labs</strong><script>alert(1)</script></p>',
        scheduledAtUtc: new Date(Date.now() + 60_000).toISOString(),
        delayBetweenEmailsSec: 10,
        hourlyLimit: 50,
      }),
    });

    expect(scheduleRes.status).toBe(201);
    const scheduled = (await scheduleRes.json()) as {
      scheduledCount: number;
      emails: Array<{ id: string; toEmail: string }>;
    };
    expect(scheduled.scheduledCount).toBe(2);
    expect(enqueuedJobs).toHaveLength(2);

    // List scheduled emails
    const listRes = await fetch(`${serverUrl}/api/emails?status=scheduled&q=prospect1`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; status: string; bodyHtml: string }>;
      counts: { scheduled: number; sent: number };
    };
    expect(listJson.items).toHaveLength(1);
    expect(listJson.items[0].bodyHtml).not.toContain('<script>');
    expect(listJson.counts.scheduled).toBe(2);

    // Execute worker handler for the first email with mocked Ethereal sender
    const firstId = scheduled.emails[0].id;
    const mockSend = vi.fn().mockResolvedValue({
      messageId: '<msg-123@ethereal.email>',
      previewUrl: 'https://ethereal.email/message/abc123',
      accepted: ['prospect1@example.com'],
      response: '250 Accepted',
      etherealUser: 'test@ethereal.email',
    });

    const result = await processEmailJob(
      {
        id: `email-${firstId}`,
        data: {
          emailId: firstId,
          campaignId: null,
          fromEmail: 'oliver.brown@domain.io',
          scheduledForUtc: new Date().toISOString(),
          hourlyLimit: 50,
          delayBetweenEmailsSec: 0,
        },
        attemptsMade: 0,
        opts: { attempts: 5 },
        moveToDelayed: vi.fn(),
      },
      'token-1',
      { sendMail: mockSend }
    );

    expect(result.previewUrl).toBe('https://ethereal.email/message/abc123');

    // Fetch detail view and confirm preview URL + audit events
    const detailRes = await fetch(`${serverUrl}/api/emails/${firstId}`);
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      email: { status: string; previewUrl: string; messageId: string };
      events: Array<{ status: string }>;
    };
    expect(detail.email.status).toBe('sent');
    expect(detail.email.previewUrl).toBe('https://ethereal.email/message/abc123');
    expect(detail.events.map((e) => e.status)).toEqual(['scheduled', 'processing', 'sent']);

    // Test star toggle
    const starRes = await fetch(`${serverUrl}/api/emails/${firstId}/star`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isStarred: true }),
    });
    expect(starRes.status).toBe(200);
    const starJson = (await starRes.json()) as { isStarred: boolean };
    expect(starJson.isStarred).toBe(true);

    // Test hourly limit guard in worker moves job to next UTC hour using DelayedError
    const secondId = scheduled.emails[1].id;
    const moveToDelayed = vi.fn().mockResolvedValue(undefined);
    const mockRedis = {
      incr: vi.fn().mockResolvedValue(51),
      expire: vi.fn().mockResolvedValue(1),
      decr: vi.fn().mockResolvedValue(50),
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
    };

    await expect(
      processEmailJob(
        {
          id: `email-${secondId}`,
          data: {
            emailId: secondId,
            campaignId: null,
            fromEmail: 'oliver.brown@domain.io',
            scheduledForUtc: new Date().toISOString(),
            hourlyLimit: 50,
            delayBetweenEmailsSec: 0,
          },
          attemptsMade: 0,
          opts: { attempts: 5 },
          moveToDelayed,
        },
        'token-2',
        { redis: mockRedis }
      )
    ).rejects.toBeInstanceOf(DelayedError);
    expect(moveToDelayed).toHaveBeenCalledTimes(1);

    // Cancel the second delayed email
    const cancelRes = await fetch(`${serverUrl}/api/emails/${secondId}`, {
      method: 'DELETE',
    });
    expect(cancelRes.status).toBe(200);
    const cancelJson = (await cancelRes.json()) as { status: string };
    expect(cancelJson.status).toBe('cancelled');
  });

  it('redirects directly to Google OAuth when configured and surfaces error when unconfigured', async () => {
    const prevClientId = process.env.GOOGLE_CLIENT_ID;
    const prevClientSecret = process.env.GOOGLE_CLIENT_SECRET;
    try {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;

      const statusUnconfigured = await (await fetch(`${serverUrl}/api/auth/google/status`)).json();
      expect(statusUnconfigured.configured).toBe(false);

      const startUnconfigured = await fetch(`${serverUrl}/api/auth/google/start`, {
        redirect: 'manual',
      });
      expect(startUnconfigured.status).toBe(302);
      expect(startUnconfigured.headers.get('location')).toContain('auth_error=google_not_configured');

      process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
      process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';

      const startConfigured = await fetch(`${serverUrl}/api/auth/google/start`, {
        redirect: 'manual',
      });
      expect(startConfigured.status).toBe(302);
      const location = startConfigured.headers.get('location') ?? '';
      expect(location.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')).toBe(true);
      expect(location).toContain('client_id=test-client-id.apps.googleusercontent.com');
      expect(location).toContain('scope=openid+email+profile');
    } finally {
      if (prevClientId !== undefined) process.env.GOOGLE_CLIENT_ID = prevClientId;
      else delete process.env.GOOGLE_CLIENT_ID;
      if (prevClientSecret !== undefined) process.env.GOOGLE_CLIENT_SECRET = prevClientSecret;
      else delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });
});
