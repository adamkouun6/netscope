import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { runNetworkCheck } from '../src/lib/server/network';
import { ApiFailure } from '../src/lib/server/base';

const expected = Buffer.from(`Bearer ${process.env.PROBE_SERVICE_TOKEN || ''}`);
if (!process.env.PROBE_SERVICE_TOKEN) throw new Error('PROBE_SERVICE_TOKEN is required');
let active = 0;

createServer({ requestTimeout: 25_000, headersTimeout: 5000 }, async (request, response) => {
  const auth = Buffer.from(request.headers.authorization || '');
  if (request.method !== 'GET' || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
    response.writeHead(403).end();
    return;
  }
  const url = new URL(request.url || '/', 'http://probe');
  if (url.pathname !== '/check') { response.writeHead(404).end(); return; }
  if (active >= 8) { response.writeHead(503).end(); return; }
  active++;
  try {
    const result = await runNetworkCheck(url.searchParams.get('kind'), url.searchParams.get('target'), undefined, url.searchParams.get('expectedIp'));
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
  } catch (error) {
    response.writeHead(error instanceof ApiFailure ? error.status : 502).end();
  } finally { active--; }
}).listen(3100, '0.0.0.0');
