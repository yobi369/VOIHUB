// Boots the committed serverless bundle on a real port and checks the behaviour that matters
// most for production: health, auth required on AI routes, JSON errors, no framework banner.
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.FIREBASE_WEB_API_KEY ||= 'ci-dummy-key';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;

const { createApp } = await import('../server-bundle/app.mjs');
const server = http.createServer(createApp());
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

try {
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');

  for (const route of ['/api/lesson/generate', '/api/practice/generate', '/api/tutor/chat']) {
    const res = await fetch(base + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grade: 3, subjectName: 'AI', topic: 'Robots', message: 'hi' }),
    });
    assert.equal(res.status, 401, `${route} must require sign-in`);
    assert.match((await res.json()).error, /sign in/i);
  }

  const bad = await fetch(`${base}/api/tutor/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'Invalid JSON body.');

  const missing = await fetch(`${base}/api/nope`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'Not found.');

  console.log('serverless bundle smoke test passed');
} finally {
  server.close();
}
