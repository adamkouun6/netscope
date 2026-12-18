import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {asnPages, asnSitemap} from '../services/asn-pages.mjs';

const intel = mkdtempSync(join(tmpdir(), 'asn-intel-'));
const analytics = mkdtempSync(join(tmpdir(), 'asn-analytics-'));
process.env.INTEL_DIR = intel;
process.env.ANALYTICS_DIR = analytics;
writeFileSync(join(intel, 'bgp-asns.csv'), 'asn,name,class\nAS15169,Google LLC,Content\nAS666,"<script>alert(1)</script>",Eyeball\nAS2601,Pitline,Eyeball\n');
writeFileSync(join(intel, 'bgp-tag-cdn.csv'), 'AS15169,Google LLC\n');
writeFileSync(join(analytics, 'asn.json'), JSON.stringify([['AS2601', 'RADIOLINK-AS Pitline Ltd', 'Так'], ['AS3326', 'Datagroup', 'Ні']]));

function get(url: string) {
  let status = 0, headers: Record<string, string> = {}, body = '';
  const handled = asnPages({url, method: 'GET'}, {writeHead(s: number, h: Record<string, string>) { status = s; headers = h; }, end(b?: string) { body = b ?? ''; }});
  return {handled, status, headers, body};
}

test('Ukrainian ASN visible in BGP is indexable, with RIPE organisation and attribution', () => {
  const r = get('/asn/2601');
  assert.equal(r.handled, true);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.body, /noindex/);
  assert.match(r.body, /AS2601 · Pitline/);
  assert.match(r.body, /RADIOLINK-AS Pitline Ltd/);
  assert.match(r.body, /href="https:\/\/bgp\.tools\/"/);
  assert.match(r.body, /<link rel="canonical" href="https:\/\/netscope\.org\.uk\/asn\/2601">/);
  assert.doesNotMatch(r.body, /<script/i);
});

test('foreign or hidden ASNs render with noindex; English path works', () => {
  const g = get('/en/asn/15169');
  assert.equal(g.status, 200);
  assert.match(g.body, /<meta name="robots" content="noindex">/);
  assert.match(g.body, /lang="en"/);
  assert.match(g.body, /Content and hosting/);
  assert.match(g.body, /CDN/);
  assert.match(get('/asn/3326').body, /noindex/);
});

test('names from upstream data are HTML-escaped', () => {
  const r = get('/asn/666');
  assert.doesNotMatch(r.body, /<script>alert/);
  assert.match(r.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('unknown, malformed and out-of-range ASNs fall through to the app 404', () => {
  for (const url of ['/asn/999999', '/asn/0', '/asn/abc', '/asn/99999999999', '/asnx/1', '/asn/2601/x']) {
    assert.equal(get(url).handled, false, url);
  }
  const slash = get('/asn/2601/');
  assert.equal(slash.status, 308);
  assert.equal(slash.headers.Location, '/asn/2601');
  const zeros = get('/en/asn/0002601');
  assert.equal(zeros.status, 308);
  assert.equal(zeros.headers.Location, '/en/asn/2601');
});

test('ASN sitemap lists only Ukrainian ASNs visible in BGP, in both languages', () => {
  const xml = asnSitemap();
  assert.match(xml, /<loc>https:\/\/netscope\.org\.uk\/asn\/2601<\/loc>/);
  assert.match(xml, /<loc>https:\/\/netscope\.org\.uk\/en\/asn\/2601<\/loc>/);
  assert.doesNotMatch(xml, /3326|15169/);
  assert.equal(get('/sitemap-asn.xml').headers['Content-Type'], 'application/xml; charset=utf-8');
});
