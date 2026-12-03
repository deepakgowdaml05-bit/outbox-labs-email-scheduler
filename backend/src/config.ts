import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parsePositiveInt(process.env.PORT, 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',
  databasePath: path.resolve(process.cwd(), process.env.DATABASE_PATH ?? './data/outbox.db'),
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || undefined,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || undefined,
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:4000/api/auth/google/callback',
  },
  redis: {
    url: process.env.REDIS_URL,
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: parsePositiveInt(process.env.REDIS_PORT, 6379),
    password: process.env.REDIS_PASSWORD || undefined,
  },
  ethereal: {
    host: process.env.ETHEREAL_HOST ?? 'smtp.ethereal.email',
    port: parsePositiveInt(process.env.ETHEREAL_PORT, 587),
    user: process.env.ETHEREAL_USER || undefined,
    pass: process.env.ETHEREAL_PASS || undefined,
  },
  worker: {
    concurrency: parsePositiveInt(process.env.WORKER_CONCURRENCY, 5),
    rateLimitMax: parsePositiveInt(process.env.WORKER_RATE_LIMIT_MAX, 30),
    rateLimitDurationMs: parsePositiveInt(process.env.WORKER_RATE_LIMIT_DURATION_MS, 1000),
    maxAttempts: parsePositiveInt(process.env.MAX_RETRY_ATTEMPTS, 5),
    retryBackoffMs: parsePositiveInt(process.env.RETRY_BACKOFF_MS, 5000),
  },
};
