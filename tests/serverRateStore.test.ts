import assert from 'node:assert/strict';
import test from 'node:test';

import { createSharedDailyCap, createSharedRateLimiter, remoteStoreFromEnv } from '../serverRateStore.ts';

/** Minimal in-memory stand-in for the Upstash REST pipeline endpoint. */
function fakeRedis() {
  const counts = new Map<string, number>();
  const calls: any[] = [];
  const fetcher = (async (url: string, init: any) => {
    calls.push({ url, init });
    assert.equal(init.headers.Authorization, 'Bearer secret');
    const commands: string[][] = JSON.parse(init.body);
    const out = commands.map(([cmd, key]) => {
      if (cmd === 'INCR') {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return { result: next };
      }
      return { result: 1 };
    });
    return new Response(JSON.stringify(out), { status: 200 });
  }) as unknown as typeof fetch;
  return { counts, calls, fetcher, store: { url: 'https://redis.example', token: 'secret', fetcher } };
}

test('remoteStoreFromEnv reads Upstash and Vercel variable names', () => {
  assert.equal(remoteStoreFromEnv({}), null);
  assert.equal(remoteStoreFromEnv({ KV_REST_API_URL: 'https://x' }), null);
  assert.deepEqual(remoteStoreFromEnv({ KV_REST_API_URL: 'https://x/', KV_REST_API_TOKEN: 't' }), {
    url: 'https://x',
    token: 't',
  });
  assert.deepEqual(remoteStoreFromEnv({ UPSTASH_REDIS_REST_URL: 'https://u', UPSTASH_REDIS_REST_TOKEN: 'k' }), {
    url: 'https://u',
    token: 'k',
  });
});

test('shared limiter counts across instances and blocks after the maximum', async () => {
  const redis = fakeRedis();
  let t = 1_000_000;
  const a = createSharedRateLimiter({ prefix: 'user', windowMs: 60_000, max: 2, store: redis.store, now: () => t });
  const b = createSharedRateLimiter({ prefix: 'user', windowMs: 60_000, max: 2, store: redis.store, now: () => t });

  assert.equal((await a.check('u1')).allowed, true);
  assert.equal((await b.check('u1')).allowed, true); // different instance, same shared counter
  const blocked = await a.check('u1');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1 && blocked.retryAfterSeconds <= 60);
  assert.equal((await a.check('u2')).allowed, true, 'other users are unaffected');

  t += 61_000; // next window
  assert.equal((await a.check('u1')).allowed, true);
});

test('shared limiter falls back to per-instance limits when the store fails', async () => {
  const failing = {
    url: 'https://redis.example',
    token: 'secret',
    fetcher: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
  };
  const limiter = createSharedRateLimiter({ prefix: 'ip', windowMs: 60_000, max: 1, store: failing });
  assert.equal((await limiter.check('1.2.3.4')).allowed, true);
  assert.equal((await limiter.check('1.2.3.4')).allowed, false, 'still limited locally');
});

test('shared limiter without a store behaves like the in-memory limiter', async () => {
  const limiter = createSharedRateLimiter({ prefix: 'ip', windowMs: 60_000, max: 1, store: null });
  assert.equal((await limiter.check('a')).allowed, true);
  assert.equal((await limiter.check('a')).allowed, false);
});

test('shared daily cap is shared, resets per UTC day, and falls back on errors', async () => {
  const redis = fakeRedis();
  let now = Date.UTC(2026, 10, 30, 12);
  const a = createSharedDailyCap({ limit: 2, store: redis.store, now: () => now });
  const b = createSharedDailyCap({ limit: 2, store: redis.store, now: () => now });
  assert.equal(await a.tryConsume(), true);
  assert.equal(await b.tryConsume(), true);
  assert.equal(await a.tryConsume(), false);
  now += 24 * 3600 * 1000;
  assert.equal(await b.tryConsume(), true);

  const failing = {
    url: 'https://redis.example',
    token: 't',
    fetcher: (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch,
  };
  const cap = createSharedDailyCap({ limit: 1, store: failing, now: () => now });
  assert.equal(await cap.tryConsume(), true);
  assert.equal(await cap.tryConsume(), false);
});
