import { Queue } from 'bullmq';
import { config } from './config.js';
import { createRedisConnection } from './redis.js';

export const EMAIL_QUEUE_NAME = 'email-send-queue';

export interface EmailJobPayload {
  emailId: string;
  campaignId: string | null;
  fromEmail: string;
  scheduledForUtc: string;
  hourlyLimit: number;
  delayBetweenEmailsSec: number;
}

let queueInstance: Queue<EmailJobPayload> | null = null;

export function getEmailQueue(): Queue<EmailJobPayload> {
  if (!queueInstance) {
    const connection = createRedisConnection('queue');
    queueInstance = new Queue<EmailJobPayload>(EMAIL_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: config.worker.maxAttempts,
        backoff: {
          type: 'exponential',
          delay: config.worker.retryBackoffMs,
        },
        removeOnComplete: {
          age: 60 * 60 * 24 * 7,
          count: 5000,
        },
        removeOnFail: {
          age: 60 * 60 * 24 * 14,
          count: 5000,
        },
      },
    });
  }
  return queueInstance;
}

export async function enqueueEmailJob(params: {
  emailId: string;
  campaignId: string | null;
  fromEmail: string;
  scheduledForUtcMs: number;
  hourlyLimit: number;
  delayBetweenEmailsSec: number;
}): Promise<string> {
  const queue = getEmailQueue();
  const client = await queue.client;
  if (client.status !== 'ready') {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off('ready', onReady);
        reject(new Error(`Redis unavailable at ${config.redis.host}:${config.redis.port}`));
      }, 2500);
      const onReady = () => {
        clearTimeout(timer);
        resolve();
      };
      client.once('ready', onReady);
    });
  }

  const delay = Math.max(0, params.scheduledForUtcMs - Date.now());
  const jobId = `email-${params.emailId}`;

  const job = await queue.add(
    'send-email',
    {
      emailId: params.emailId,
      campaignId: params.campaignId,
      fromEmail: params.fromEmail,
      scheduledForUtc: new Date(params.scheduledForUtcMs).toISOString(),
      hourlyLimit: params.hourlyLimit,
      delayBetweenEmailsSec: params.delayBetweenEmailsSec,
    },
    {
      jobId,
      delay,
    }
  );

  return String(job.id ?? jobId);
}

export async function removeScheduledJob(jobId: string | null): Promise<boolean> {
  if (!jobId) return false;
  const queue = getEmailQueue();
  const job = await queue.getJob(jobId);
  if (!job) return false;
  const state = await job.getState();
  if (state === 'delayed' || state === 'waiting' || state === 'prioritized') {
    await job.remove();
    return true;
  }
  return false;
}

export async function closeEmailQueue(): Promise<void> {
  if (queueInstance) {
    await queueInstance.close();
    queueInstance = null;
  }
}
