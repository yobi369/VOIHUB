// Shared rate-limit / daily-cap store for serverless hosts (e.g. Vercel), where every request
// may land on a different short-lived instance so in-memory counters do not limit anything.
// Talks to an Upstash-compatible Redis REST API with plain fetch (no extra dependency). If no
// store is configured, or it is unreachable, it falls back to the per-instance limiters.

import { createDailyCap, createRateLimiter, type RateLimitResult } from './serverGuards.ts';

type Fetcher = typeof fetch;

export interface RemoteStore {
  url: string;
  token: string;
  fetcher?: Fetcher;
}

/** Supports both Upstash's own variable names and the ones Vercel's Redis integration injects. */
export function remoteStoreFromEnv(env: Record<string, string | undefined> = process.env): RemoteStore | null {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

async function increment(store: RemoteStore, key: string, ttlSeconds: number): Promise<number> {
  const doFetch = store.fetcher ?? fetch;
  const res = await doFetch(`${store.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${store.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([
      ['INCR', key],
      ['EXPIRE', key, String(ttlSeconds)],
    ]),
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new Error(`Rate store responded with HTTP ${res.status}`);
  const data: any = await res.json();
  const count = Number(data?.[0]?.result);
  if (!Number.isFinite(count)) throw new Error('Rate store returned an unexpected response');
  return count;
}

export interface SharedLimiter {
  check(id: string): Promise<RateLimitResult>;
}

export function createSharedRateLimiter(opts: {
  prefix: string;
  windowMs: number;
  max: number;
  store: RemoteStore | null;
  now?: () => number;
}): SharedLimiter {
  const now = opts.now ?? Date.now;
  const fallback = createRateLimiter({ windowMs: opts.windowMs, max: opts.max, now });
  const ttlSeconds = Math.ceil(opts.windowMs / 1000) * 2;

  return {
    async check(id: string): Promise<RateLimitResult> {
      if (!opts.store) return fallback.check(id);
      try {
        const t = now();
        const windowIndex = Math.floor(t / opts.windowMs);
        const count = await increment(opts.store, `rl:${opts.prefix}:${windowIndex}:${id}`, ttlSeconds);
        if (count > opts.max) {
          const retryAfterSeconds = Math.max(1, Math.ceil(((windowIndex + 1) * opts.windowMs - t) / 1000));
          return { allowed: false, retryAfterSeconds };
        }
        return { allowed: true, retryAfterSeconds: 0 };
      } catch {
        console.warn('Shared rate store unavailable; using per-instance limit.');
        return fallback.check(id);
      }
    },
  };
}

export interface SharedDailyCap {
  tryConsume(): Promise<boolean>;
}

/** Global cap on AI calls per UTC day, shared across instances when a store is configured. */
export function createSharedDailyCap(opts: {
  limit: number;
  store: RemoteStore | null;
  now?: () => number;
}): SharedDailyCap {
  const now = opts.now ?? Date.now;
  const fallback = createDailyCap(opts.limit, now);

  return {
    async tryConsume(): Promise<boolean> {
      if (!opts.store) return fallback.tryConsume();
      try {
        const day = new Date(now()).toISOString().slice(0, 10);
        const count = await increment(opts.store, `cap:${day}`, 2 * 24 * 60 * 60);
        return count <= opts.limit;
      } catch {
        console.warn('Shared rate store unavailable; using per-instance daily cap.');
        return fallback.tryConsume();
      }
    },
  };
}
