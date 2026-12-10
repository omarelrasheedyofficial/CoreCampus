import fs from 'node:fs';
import { Redis } from 'ioredis';
import { RedisStore } from 'rate-limit-redis';
import { env } from './env.js';

// Shared, persistent rate-limit storage (F-G07-01). With REDIS_URL set every limiter keeps its counters in Redis, so they survive restarts and are shared by all
// instances of the same portal. Counters of different portals and limiters never mix because every key starts with cc:rl:<portal>:<limiter>:.
// Without REDIS_URL the limiters keep the previous per-process in-memory behaviour (a warning is logged in production).
// If Redis is unreachable the limiter fails OPEN (requests are served, the error is logged): a Redis outage must not take the portal down.

const PORTAL = (() => {
  try {
    const { name } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    return name.replace(/^campuscore-/, '').replace(/-portal-backend$/, '') || 'unknown';
  } catch {
    return 'unknown';
  }
})();

let client = null;
let lastLog = 0;
export const logOnce = (message) => {
  const now = Date.now();
  if (now - lastLog > 30_000) { lastLog = now; console.error(`[rate-limit] ${message}`); }
};

function getClient() {
  if (client) return client;
  const url = process.env.REDIS_URL;
  if (!url) return null;
  client = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    commandTimeout: 1000,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
  // The URL carries credentials: never log it.
  client.on('ready', () => console.log('[rate-limit] Redis connected: shared rate-limit store active.'));
  client.on('error', (err) => logOnce(`Redis error (${err.code || err.name}); rate limiting passes requests until it recovers.`));
  return client;
}

class SharedStore extends RedisStore {
  // The first connection may not be ready when the app starts; the scripts are (re)loaded on first use, so a failed init is not fatal.
  async init(options) {
    try { await super.init(options); } catch { logOnce('Redis not ready at start; scripts will load on first use.'); }
  }
}

export const rateLimitBackend = () => (process.env.REDIS_URL ? 'redis' : 'memory');

/** Store for one limiter, or undefined (default in-memory store) when REDIS_URL is not configured. */
export function createRateLimitStore(name) {
  const redis = getClient();
  if (!redis) {
    // Production guard: with RATE_LIMIT_REQUIRE_REDIS=true a missing REDIS_URL stops the start-up (the platform keeps the previous deployment) instead of silently using per-process limits.
    if (process.env.RATE_LIMIT_REQUIRE_REDIS === 'true') throw new Error('REDIS_URL is required because RATE_LIMIT_REQUIRE_REDIS=true');
    if (env.isProduction) logOnce('REDIS_URL is not set: rate limits are per process and reset on restart.');
    return undefined;
  }
  return new SharedStore({ prefix: `cc:rl:${PORTAL}:${name}:`, sendCommand: (...args) => redis.call(...args) });
}
