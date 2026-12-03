import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export type EmailStatus =
  | 'scheduled'
  | 'processing'
  | 'retrying'
  | 'sent'
  | 'failed'
  | 'cancelled';

export interface AttachmentPayload {
  filename: string;
  contentType: string;
  size: number;
  contentBase64?: string;
}

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  authProvider: string;
  createdAt: string;
}

export interface EmailEventRecord {
  id: number;
  emailId: string;
  status: string;
  message: string;
  attempt: number;
  createdAt: string;
}

export interface EmailRecord {
  id: string;
  campaignId: string | null;
  userId: string | null;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  toName: string | null;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  snippet: string;
  attachments: AttachmentPayload[];
  status: EmailStatus;
  isStarred: boolean;
  scheduledForUtc: string;
  sentAtUtc: string | null;
  delayBetweenEmailsSec: number;
  hourlyLimit: number;
  bullmqJobId: string | null;
  attempts: number;
  maxAttempts: number;
  messageId: string | null;
  previewUrl: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export function hashPassword(password: string, salt?: string): string {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return `${actualSalt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function initDatabase(dbPath: string = config.databasePath): DatabaseSync {
  if (dbInstance && dbInstancePath === dbPath) {
    return dbInstance;
  }

  if (dbInstance && dbInstancePath !== dbPath) {
    dbInstance.close();
    dbInstance = null;
    dbInstancePath = null;
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = NORMAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      avatar_url TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'password',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      sender_name TEXT NOT NULL,
      sender_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_html TEXT NOT NULL,
      body_text TEXT NOT NULL,
      delay_between_emails_sec INTEGER NOT NULL DEFAULT 0,
      hourly_limit INTEGER NOT NULL DEFAULT 0,
      scheduled_start_utc TEXT NOT NULL,
      total_recipients INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS emails (
      id TEXT PRIMARY KEY,
      campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      from_name TEXT NOT NULL,
      from_email TEXT NOT NULL,
      to_email TEXT NOT NULL,
      to_name TEXT,
      subject TEXT NOT NULL,
      body_html TEXT NOT NULL,
      body_text TEXT NOT NULL,
      snippet TEXT NOT NULL,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'scheduled',
      is_starred INTEGER NOT NULL DEFAULT 0,
      scheduled_for_utc TEXT NOT NULL,
      sent_at_utc TEXT,
      delay_between_emails_sec INTEGER NOT NULL DEFAULT 0,
      hourly_limit INTEGER NOT NULL DEFAULT 0,
      bullmq_job_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      message_id TEXT,
      preview_url TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_emails_status_scheduled ON emails(status, scheduled_for_utc);
    CREATE INDEX IF NOT EXISTS idx_emails_from_scheduled ON emails(from_email, scheduled_for_utc);
    CREATE INDEX IF NOT EXISTS idx_emails_starred ON emails(is_starred);
    CREATE INDEX IF NOT EXISTS idx_emails_campaign ON emails(campaign_id);

    CREATE TABLE IF NOT EXISTS email_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email_id TEXT NOT NULL REFERENCES emails(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      attempt INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_email_events_email_id ON email_events(email_id, id);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  seedDefaultUsers(db);

  dbInstance = db;
  dbInstancePath = dbPath;
  return db;
}

function seedDefaultUsers(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('oliver.brown@domain.io');
  if (!existing) {
    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, avatar_url, auth_provider, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'user-oliver-brown',
      'Oliver Brown',
      'oliver.brown@domain.io',
      hashPassword('outbox123'),
      null,
      'google',
      now
    );
  }
}

export function getDb(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }
  const envPath = process.env.DATABASE_PATH
    ? path.resolve(process.cwd(), process.env.DATABASE_PATH)
    : config.databasePath;
  return initDatabase(envPath);
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    dbInstancePath = null;
  }
}

function mapEmailRow(row: Record<string, unknown>): EmailRecord {
  let attachments: AttachmentPayload[] = [];
  try {
    attachments = JSON.parse(String(row.attachments_json ?? '[]')) as AttachmentPayload[];
  } catch {
    attachments = [];
  }

  return {
    id: String(row.id),
    campaignId: row.campaign_id ? String(row.campaign_id) : null,
    userId: row.user_id ? String(row.user_id) : null,
    fromName: String(row.from_name),
    fromEmail: String(row.from_email),
    toEmail: String(row.to_email),
    toName: row.to_name ? String(row.to_name) : null,
    subject: String(row.subject),
    bodyHtml: String(row.body_html),
    bodyText: String(row.body_text),
    snippet: String(row.snippet),
    attachments,
    status: String(row.status) as EmailStatus,
    isStarred: Number(row.is_starred) === 1,
    scheduledForUtc: String(row.scheduled_for_utc),
    sentAtUtc: row.sent_at_utc ? String(row.sent_at_utc) : null,
    delayBetweenEmailsSec: Number(row.delay_between_emails_sec ?? 0),
    hourlyLimit: Number(row.hourly_limit ?? 0),
    bullmqJobId: row.bullmq_job_id ? String(row.bullmq_job_id) : null,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    messageId: row.message_id ? String(row.message_id) : null,
    previewUrl: row.preview_url ? String(row.preview_url) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function addEmailEvent(
  db: DatabaseSync,
  emailId: string,
  status: string,
  message: string,
  attempt = 0
): void {
  db.prepare(`
    INSERT INTO email_events (email_id, status, message, attempt, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(emailId, status, message, attempt, new Date().toISOString());
}

export function getEmailEvents(db: DatabaseSync, emailId: string): EmailEventRecord[] {
  const rows = db
    .prepare('SELECT id, email_id, status, message, attempt, created_at FROM email_events WHERE email_id = ? ORDER BY id ASC')
    .all(emailId) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: Number(row.id),
    emailId: String(row.email_id),
    status: String(row.status),
    message: String(row.message),
    attempt: Number(row.attempt),
    createdAt: String(row.created_at),
  }));
}

export function getEmailById(db: DatabaseSync, id: string): EmailRecord | null {
  const row = db.prepare('SELECT * FROM emails WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapEmailRow(row) : null;
}

export function getScheduledCountsByHourBucket(
  db: DatabaseSync,
  fromEmail: string,
  fromUtcIso: string
): Map<number, number> {
  const rows = db
    .prepare(`
      SELECT scheduled_for_utc
      FROM emails
      WHERE LOWER(from_email) = LOWER(?)
        AND status IN ('scheduled', 'processing', 'retrying', 'sent')
        AND scheduled_for_utc >= ?
    `)
    .all(fromEmail, fromUtcIso) as Record<string, unknown>[];

  const counts = new Map<number, number>();
  for (const row of rows) {
    const ms = Date.parse(String(row.scheduled_for_utc));
    if (Number.isFinite(ms)) {
      const bucket = Math.floor(ms / 3_600_000);
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }
  }
  return counts;
}

export function getStatusCounts(db: DatabaseSync): {
  scheduled: number;
  sent: number;
  failed: number;
  starred: number;
} {
  const rows = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status IN ('scheduled', 'processing', 'retrying') THEN 1 ELSE 0 END) AS scheduled_count,
        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
        SUM(CASE WHEN status IN ('failed', 'retrying') THEN 1 ELSE 0 END) AS failed_count,
        SUM(CASE WHEN is_starred = 1 AND status != 'cancelled' THEN 1 ELSE 0 END) AS starred_count
      FROM emails
    `)
    .get() as Record<string, unknown>;

  return {
    scheduled: Number(rows?.scheduled_count ?? 0),
    sent: Number(rows?.sent_count ?? 0),
    failed: Number(rows?.failed_count ?? 0),
    starred: Number(rows?.starred_count ?? 0),
  };
}

export interface ListEmailsParams {
  status?: string;
  q?: string;
  starred?: boolean;
  page?: number;
  limit?: number;
}

export function listEmails(db: DatabaseSync, params: ListEmailsParams) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const offset = (page - 1) * limit;

  const whereClauses: string[] = ["status != 'cancelled'"];
  const args: (string | number)[] = [];

  if (params.status === 'scheduled') {
    whereClauses.push("status IN ('scheduled', 'processing', 'retrying')");
  } else if (params.status === 'sent') {
    whereClauses.push("status = 'sent'");
  } else if (params.status === 'failed') {
    whereClauses.push("status IN ('failed', 'retrying')");
  } else if (params.status && params.status !== 'all') {
    whereClauses.push('status = ?');
    args.push(params.status);
  }

  if (params.starred) {
    whereClauses.push('is_starred = 1');
  }

  if (params.q && params.q.trim().length > 0) {
    const term = `%${params.q.trim().toLowerCase()}%`;
    whereClauses.push(
      '(LOWER(to_email) LIKE ? OR LOWER(COALESCE(to_name, \'\')) LIKE ? OR LOWER(subject) LIKE ? OR LOWER(snippet) LIKE ?)'
    );
    args.push(term, term, term, term);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const orderSql =
    params.status === 'sent'
      ? 'ORDER BY COALESCE(sent_at_utc, updated_at) DESC, created_at DESC'
      : 'ORDER BY scheduled_for_utc ASC, created_at DESC';

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS total FROM emails ${whereSql}`)
    .get(...args) as Record<string, unknown>;
  const total = Number(totalRow?.total ?? 0);

  const rows = db
    .prepare(
      `SELECT id, campaign_id, user_id, from_name, from_email, to_email, to_name, subject,
              body_html, body_text, snippet, attachments_json, status, is_starred,
              scheduled_for_utc, sent_at_utc, delay_between_emails_sec, hourly_limit,
              bullmq_job_id, attempts, max_attempts, message_id, preview_url, last_error,
              created_at, updated_at
       FROM emails
       ${whereSql}
       ${orderSql}
       LIMIT ? OFFSET ?`
    )
    .all(...args, limit, offset) as Record<string, unknown>[];

  const items = rows.map((row) => {
    const mapped = mapEmailRow(row);
    // Strip attachment base64 payloads from list responses for snappy rendering
    return {
      ...mapped,
      attachments: mapped.attachments.map(({ filename, contentType, size }) => ({
        filename,
        contentType,
        size,
      })),
    };
  });

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    counts: getStatusCounts(db),
  };
}

export function getSetting(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value?: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(db: DatabaseSync, key: string, value: string): void {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, now);
}
