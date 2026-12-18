import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {asnInfo, asnTags, csvLine, dropFor, resetIntelCache, torExit} from '../services/intel/data.mjs';
import {jobs, tick, USER_AGENT, validators} from '../services/intel/sync.mjs';

const dir = mkdtempSync(join(tmpdir(), 'intel-'));
process.env.INTEL_DIR = dir;
const drop = ['{"cidr":"1.10.16.0/20","sblid":"SBL256894","rir":"apnic"}', 'not json',
  '{"type":"metadata","timestamp":1797524804,"records":1}'].join('\n');

test('missing datasets degrade to null instead of throwing', () => {
  resetIntelCache();
  assert.equal(torExit('1.2.3.4'), null);
  assert.equal(dropFor('1.10.16.5'), undefined);
  assert.equal(asnInfo(13335), null);
  assert.deepEqual(asnTags(13335), []);
});

test('Tor, DROP, bgp.tools names and tags are parsed and matched', () => {
  writeFileSync(join(dir, 'tor-exits.txt'), '# comment\n171.25.193.25\nbad\n');
  writeFileSync(join(dir, 'drop_v4.json'), drop);
  writeFileSync(join(dir, 'drop_v6.json'), '{"cidr":"2a06:e480::/29","sblid":"SBL1"}\n{"type":"metadata"}');
  writeFileSync(join(dir, 'bgp-asns.csv'), 'asn,name,class\nAS13335,"Cloudflare, Inc.",Content\nAS15169,Google LLC,Content\n');
  writeFileSync(join(dir, 'bgp-tag-cdn.csv'), 'AS13335,"Cloudflare, Inc."\n');
  writeFileSync(join(dir, 'bgp-tag-anycast.csv'), 'AS13335,"Cloudflare, Inc."\nAS15169,Google LLC\n');
  resetIntelCache();
  assert.equal(torExit('171.25.193.25'), true);
  assert.equal(torExit('::ffff:171.25.193.25'), true);
  assert.equal(torExit('8.8.8.8'), false);
  assert.deepEqual(dropFor('1.10.31.255'), {cidr: '1.10.16.0/20', sblid: 'SBL256894'});
  assert.equal(dropFor('1.10.32.0'), null);
  assert.deepEqual(dropFor('2a06:e480::1'), {cidr: '2a06:e480::/29', sblid: 'SBL1'});
  assert.deepEqual(asnInfo(13335), {name: 'Cloudflare, Inc.', class: 'Content'});
  assert.deepEqual(asnTags(13335), ['cdn', 'anycast']);
  assert.deepEqual(asnTags(15169), ['anycast']);
});

test('a changed file is picked up after the recheck interval', (t) => {
  t.mock.timers.enable({apis: ['Date'], now: Date.now()});
  writeFileSync(join(dir, 'tor-exits.txt'), '171.25.193.25\n');
  resetIntelCache();
  assert.equal(torExit('80.67.167.81'), false);
  writeFileSync(join(dir, 'tor-exits.txt'), '171.25.193.25\n80.67.167.81\n');
  const later = new Date(Date.now() + 120_000);
  utimesSync(join(dir, 'tor-exits.txt'), later, later);
  assert.equal(torExit('80.67.167.81'), false);
  t.mock.timers.tick(61_000);
  assert.equal(torExit('80.67.167.81'), true);
});

test('CSV parser handles quotes and doubled quotes', () => {
  assert.deepEqual(csvLine('AS1,"Level 3 Parent, LLC",Unknown'), ['AS1', 'Level 3 Parent, LLC', 'Unknown']);
  assert.deepEqual(csvLine('AS2,"Say ""hi""",X'), ['AS2', 'Say "hi"', 'X']);
});

test('validators reject truncated or wrong downloads', () => {
  const v = validators();
  assert.equal(v.tor('1.1.1.1\n'), false);
  assert.equal(v.drop(drop), false); // fewer than 50 entries
  assert.equal(v.drop(Array(60).fill('{"cidr":"1.10.16.0/20","sblid":"S"}').join('\n') + '\n{"type":"metadata"}'), true);
  assert.equal(v.drop(Array(60).fill('{"cidr":"1.10.16.0/20"}').join('\n')), false); // no metadata line
  assert.equal(v.asns('<html>blocked</html>'), false);
  assert.equal(v.mmdb(Buffer.alloc(2_000_000)), false);
  const mmdb = Buffer.concat([Buffer.alloc(2_000_000), Buffer.from([0xab, 0xcd, 0xef]), Buffer.from('MaxMind.com'), Buffer.alloc(100)]);
  assert.equal(v.mmdb(mmdb), true);
});

test('bgp.tools requests carry a contact user agent; IPinfo only with a token', () => {
  assert.match(USER_AGENT, /^NetScope bgp\.tools - \S+@\S+$/);
  assert.ok(jobs({}).filter((j) => j.url.includes('bgp.tools')).every((j) => j.headers?.['User-Agent'] === USER_AGENT));
  assert.equal(jobs({}).some((j) => j.name === 'ipinfo-lite'), false);
  assert.equal(jobs({IPINFO_LITE_TOKEN: 'abc'}).some((j) => j.name === 'ipinfo-lite'), true);
});

test('a failed download keeps the previous file and never logs the token', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'intel-tick-'));
  writeFileSync(join(out, 'tor-exits.txt'), 'old');
  const old = new Date(Date.now() - 2 * 86400_000);
  utimesSync(join(out, 'tor-exits.txt'), old, old);
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>error</html>', {status: 200}));
  const lines: string[] = [];
  const status = await tick(out, {IPINFO_LITE_TOKEN: 'secret-token-123'}, (m: string) => lines.push(m));
  assert.equal(status.tor.ok, false);
  assert.equal((await import('node:fs')).readFileSync(join(out, 'tor-exits.txt'), 'utf8'), 'old');
  assert.ok(lines.every((l) => !l.includes('secret-token-123')));
  assert.ok(JSON.stringify(status).indexOf('secret-token-123') === -1);
});
