import { createApp } from './app.js';
import { config } from './config.js';
import { closeEmailQueue } from './queue.js';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`[api] Outbox Labs API listening on http://localhost:${config.port}`);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[api] Received ${signal}, closing HTTP server and queue connection...`);
  server.close(async () => {
    await closeEmailQueue();
    console.log('[api] Graceful shutdown complete.');
    process.exit(0);
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
