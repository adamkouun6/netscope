import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exposure, sanitizeExposure} from '../src/lib/server/exposure';

test('only well-formed values survive sanitising', () => {
  const r = sanitizeExposure('8.8.8.8', {
    ports: [443, 53, 53, 0, 70000, '22'], hostnames: ['dns.google', '<b>x</b>'], tags: ['cdn', 'Bad Tag'],
    vulns: ['CVE-2024-12345', 'javascript:alert(1)'], cpes: ['cpe:/a:google:dns', 'cpe:/a:<x>'],
  });
  assert.deepEqual(r.ports, [53, 443]);
  assert.deepEqual(r.hostnames, ['dns.google']);
  assert.deepEqual(r.tags, ['cdn']);
  assert.deepEqual(r.vulns, ['CVE-2024-12345']);
  assert.deepEqual(r.cpes, ['cpe:/a:google:dns']);
  assert.equal(r.found, true);
  assert.equal(sanitizeExposure('8.8.8.8', null).found, false);
});

test('private and missing addresses are refused without calling Shodan', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  for (const ip of [null, '10.0.0.1', '192.168.1.1', '127.0.0.1', '::1']) {
    await assert.rejects(exposure(ip), {status: 422});
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('404 from Shodan means no data, other failures are a soft 503', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{"detail":"No information available"}', {status: 404}));
  const r = await exposure('8.8.4.4');
  assert.equal(r.found, false);
  assert.deepEqual(r.ports, []);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => new Response('busy', {status: 500}));
  await assert.rejects(exposure('1.0.0.1'), {status: 503});
});

test('can be switched off', async () => {
  process.env.INTERNETDB = '0';
  try { await assert.rejects(exposure('9.9.9.9'), {status: 404}); } finally { delete process.env.INTERNETDB; }
});
