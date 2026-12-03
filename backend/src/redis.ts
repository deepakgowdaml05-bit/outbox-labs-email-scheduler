import { Redis, type RedisOptions } from 'ioredis';
import { config } from './config.js';

export function getRedisOptions(): RedisOptions {
  return {
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    retryStrategy(times: number) {
      return Math.min(times * 250, 5000);
    },
  };
}

export function createRedisConnection(label = 'default'): Redis {
  const client = config.redis.url
    ? new Redis(config.redis.url, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
        retryStrategy(times: number) {
          return Math.min(times * 250, 5000);
        },
      })
    : new Redis(getRedisOptions());

  client.on('error', (err) => {
    console.error(`[redis:${label}] connection error:`, err.message);
  });

  client.on('connect', () => {
    console.log(`[redis:${label}] connected`);
  });

  return client;
}
