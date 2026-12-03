import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { getDb, getStatusCounts } from './db.js';
import authRouter from './routes/auth.js';
import { createEmailsRouter, type QueueAdapter } from './routes/emails.js';

export interface CreateAppOptions {
  queueAdapter?: QueueAdapter;
}

export function createApp(options: CreateAppOptions = {}): Express {
  initDbSafe();

  const app = express();
  const applyHelmet =
    (helmet as unknown as { default?: () => express.RequestHandler }).default ??
    (helmet as unknown as () => express.RequestHandler);
  app.use(applyHelmet());
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const db = getDb();
    res.json({
      status: 'ok',
      service: 'outbox-labs-api',
      timestampUtc: new Date().toISOString(),
      counts: getStatusCounts(db),
    });
  });

  app.use('/api/auth', authRouter);
  const emailsRouter = createEmailsRouter(options.queueAdapter);
  app.use('/api/emails', emailsRouter);
  app.use('/api/jobs', emailsRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api] Unhandled error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  return app;
}

function initDbSafe(): void {
  getDb();
}
