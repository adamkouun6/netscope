import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPublicKey, verify} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {
  applyAllowlist, blocks, queryCandidates, SHRINK_ACCEPT_DAYS, build, CATEGORIES, compact, decodeBinary, encodeBinary, hash64, normalizeDomain, parseList, rejectReason,
} from '../services/intel/blocklists.mjs';
import {BACKUP_END, BACKUP_START, keygen} from '../services/intel/keygen.mjs';
import {jobs} from '../services/intel/sync.mjs';

const header = (n: number) => `# Title: test\n# Version: 2026.1217.1\n# Number of entries: ${n}\n`;
const many = (prefix: string, n: number) => Array.from({length: n}, (_, i) => `${prefix}${i}.example${i % 7}.com`);

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'nsbl-'));
  const raw = join(dir, 'raw'), out = join(dir, 'out'), keys = join(dir, 'keys');
  for (const d of [raw, out, keys]) await import('node:fs/promises').then((fs) => fs.mkdir(d, {recursive: true}));
  const allow = join(dir, 'allow.txt');
  await writeFile(allow, '# test\nplay.google.com\nbank.example.ua\n');
  const write = async (file: string, lines: string[]) => writeFile(join(raw, `bl-${file}.txt`), header(lines.length) + lines.join('\n') + '\n');
  await write('multi', [...many('ad', 25_000), 'google.com', 'matomo.bank.example.ua', 'tracker.example.org', 'x.tracker.example.org']);
  await write('tif.medium', many('bad', 60_000));
  await write('native.samsung', ['samsungads.com', 'metrics.samsung.com', 'a.b.c', 'bad domain', '1.2.3.4', '*.wild.example.net', 'Café.example.com']);
  await writeFile(join(raw, 'bl-LICENSE.txt'), 'GNU GENERAL PUBLIC LICENSE\n'.repeat(1000));
  const created = await keygen({dir: keys, input: 'correct horse battery staple\n'});
  const opts = {rawDir: raw, outDir: out, keyPath: join(keys, 'blocklist.pem'), allowlistPath: allow};
  return {dir, raw, out, keys, opts, created, write};
}

test('domains are normalised; junk is dropped', () => {
  assert.equal(normalizeDomain('*.Ads.Example.COM.'), 'ads.example.com');
  assert.equal(normalizeDomain('café.example.com'), 'xn--caf-dma.example.com');
  for (const bad of ['', 'localhost', '1.2.3.4', 'bad domain', '-x.com', 'a..b', 'x'.repeat(64) + '.com']) assert.equal(normalizeDomain(bad), null, bad);
  const {domains, meta} = parseList(header(2) + 'a.example.com\n# comment\nb.example.com extra\n\n');
  assert.deepEqual([...domains], ['a.example.com', 'b.example.com']);
  assert.equal(meta.version, '2026.1217.1');
});

test('allowlist protects the name and its parents, not its subdomains', () => {
  const set = new Set(['google.com', 'play.google.com', 'x.play.google.com', 'matomo.bank.ua', 'bank.ua', 'other.com']);
  const removed = applyAllowlist(set, new Set(['play.google.com', 'bank.ua']));
  assert.deepEqual(removed, ['bank.ua', 'google.com', 'play.google.com']);
  assert.deepEqual([...set].sort(), ['matomo.bank.ua', 'other.com', 'x.play.google.com']);
  assert.deepEqual([...compact(new Set(['a.com', 'x.a.com', 'y.x.a.com', 'b.com']))].sort(), ['a.com', 'b.com']);
});

test('binary format round-trips, is sorted as signed i64 and matches parents', () => {
  const domains = new Set(['tracker.example.org', 'ads.example.com', 'zz.example.net']);
  const buf = encodeBinary(domains);
  assert.equal(buf.toString('ascii', 0, 4), 'NSBL');
  assert.equal(buf.readUInt32BE(8), 3);
  const values = decodeBinary(buf);
  assert.deepEqual([...values], [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  assert.ok(values.includes(hash64('ads.example.com')));
  assert.equal(blocks(values, 'ads.example.com'), true);
  assert.equal(blocks(values, 'deep.sub.tracker.example.org'), true);
  assert.equal(blocks(values, 'example.org'), false);
  assert.equal(blocks(values, 'notads.example.com'), false);
  assert.throws(() => decodeBinary(buf.subarray(0, 20)));
});

test('safety checks reject tiny or sharply shrunk lists', () => {
  const ads = CATEGORIES.find((c) => c.id === 'ads-multi')!;
  assert.match(String(rejectReason(ads, 100, undefined)), /too few/);
  assert.match(String(rejectReason(ads, 60_000, 100_000)), /shrank/);
  assert.equal(rejectReason(ads, 80_000, 100_000), null);
});

test('build publishes a signed bundle that verifies with the public key', async () => {
  const f = await fixture();
  try {
    const result = await build(f.opts);
    assert.equal(result.ok, true);
    const bundle = JSON.parse(await readFile(join(f.out, 'v1', 'manifest.bundle.json'), 'utf8'));
    const body = Buffer.from(bundle.manifest, 'base64');
    const publicPem = f.created.split('\n').slice(1).join('\n').split(BACKUP_START)[0];
    assert.ok(verify('sha256', body, {key: createPublicKey(publicPem), dsaEncoding: 'der'}, Buffer.from(bundle.signature, 'base64')));
    assert.deepEqual(body, await readFile(join(f.out, 'v1', 'manifest.json')));
    const manifest = JSON.parse(body.toString());
    assert.equal(manifest.keyId, bundle.keyId);
    assert.deepEqual(manifest.categories.map((c: {id: string}) => c.id), ['ads-multi', 'threats', 'native-samsung']);
    const multi = manifest.categories[0];
    const values = decodeBinary(gunzipSync(await readFile(join(f.out, 'v1', multi.file))));
    assert.equal(values.length, multi.count);
    assert.equal(blocks(values, 'play.google.com'), false, 'allowlisted');
    assert.equal(blocks(values, 'matomo.bank.example.ua'), true, 'tracker under allowlisted bank stays blocked');
    assert.equal(blocks(values, 'x.tracker.example.org'), true);
    const text = gunzipSync(await readFile(join(f.out, 'v1', multi.text))).toString();
    assert.ok(text.includes('tracker.example.org\n') && !text.includes('x.tracker.example.org'), 'compacted plain list for GPL source');
    const samsung = manifest.categories[2];
    assert.equal(samsung.count, 5); // samsungads, metrics.samsung, a.b.c, wild.example.net, xn--caf-dma.example.com
    assert.equal(manifest.license.file, 'LICENSE-GPL-3.0.txt');
    assert.ok((await readFile(join(f.out, 'v1', 'allowlist.txt'), 'utf8')).includes('play.google.com'));
    // Unchanged input: no new version.
    const again = await build(f.opts);
    assert.equal(again.changed, false);
    assert.equal(again.version, result.version);
  } finally { await rm(f.dir, {recursive: true, force: true}); }
});

test('a broken or missing source keeps the previous category; old files are pruned after 3 days', async () => {
  const f = await fixture();
  try {
    const first = await build({...f.opts, now: new Date('2026-12-17T00:00:00Z')});
    const before = JSON.parse(await readFile(join(f.out, 'v1', 'manifest.json'), 'utf8'));
    await f.write('multi', many('ad', 100)); // shrank far below the minimum
    await rm(join(f.raw, 'bl-tif.medium.txt'));
    await f.write('native.samsung', ['samsungads.com', 'new.samsung.com', 'metrics.samsung.com', 'a.b.c', 'wild.example.net']);
    const second = await build({...f.opts, now: new Date('2026-12-18T00:00:00Z')});
    assert.equal(second.ok, true);
    assert.match(String(second.notes?.['ads-multi']), /too few.*kept previous/);
    assert.match(String(second.notes?.threats), /missing, kept previous/);
    const after = JSON.parse(await readFile(join(f.out, 'v1', 'manifest.json'), 'utf8'));
    assert.deepEqual(after.categories[0], before.categories[0]);
    assert.notEqual(after.categories[2].file, before.categories[2].file);
    const oldSamsung = before.categories[2].file;
    // Unreferenced since Dec 18: still served on Dec 20 (phones may hold the old bundle), gone after 3 days.
    await build({...f.opts, now: new Date('2026-12-20T00:00:00Z')});
    assert.ok((await readdir(join(f.out, 'v1'))).includes(oldSamsung), 'kept during grace period');
    await writeFile(join(f.out, 'v1', 'stale.bin.gz.tmp'), 'x');
    await utimes(join(f.out, 'v1', 'stale.bin.gz.tmp'), new Date('2026-12-01'), new Date('2026-12-01'));
    await build({...f.opts, now: new Date('2026-12-21T01:00:00Z')});
    const files = await readdir(join(f.out, 'v1'));
    assert.ok(!files.includes(oldSamsung), 'stale file pruned');
    assert.ok(!files.includes('stale.bin.gz.tmp'), 'leftover tmp pruned');
    assert.ok(files.includes(after.categories[2].file));
    assert.ok(first.ok);
  } finally { await rm(f.dir, {recursive: true, force: true}); }
});

test('query names are matched without label validation (underscores, long labels)', () => {
  const values = decodeBinary(encodeBinary(new Set(['google-analytics.com'])));
  for (const q of ['google-analytics.com', 'WWW.Google-Analytics.com.', 'a_b.google-analytics.com', '_x.google-analytics.com', `${'a'.repeat(70)}.google-analytics.com`]) assert.equal(blocks(values, q), true, q);
  assert.deepEqual(queryCandidates('a_b.x.example.com.'), ['a_b.x.example.com', 'x.example.com', 'example.com']);
  assert.deepEqual(queryCandidates('com'), ['com']);
  assert.deepEqual(queryCandidates('a..b.com'), []);
  assert.equal(blocks(values, 'analytics.com'), false);
});

test('a real upstream shrink is accepted after a few stable days; small lists only need the minimum', async () => {
  const f = await fixture();
  try {
    await build({...f.opts, now: new Date('2026-12-01T00:00:00Z')});
    await f.write('tif.medium', many('bad', 51_000)); // -15%: fine
    await f.write('multi', many('ad', 15_000).concat(many('ad2-', 5_500))); // 20.5k vs 25k: fine (-18%)
    const ok = await build({...f.opts, now: new Date('2026-12-02T00:00:00Z')});
    assert.deepEqual(ok.warnings, []);
    await f.write('tif.medium', many('bad', 52_000).concat(many('x', 3_000)));
    await f.write('tif.medium', many('bad', 51_000));
    // Restart from a 100k list, then a lasting drop to 60k.
    await f.write('tif.medium', many('bad', 100_000));
    await f.write('native.samsung', Array.from({length: 20}, (_, i) => `t${i}.samsung.com`));
    await build({...f.opts, now: new Date('2026-12-03T00:00:00Z')});
    await f.write('tif.medium', many('bad', 60_000));
    const day = (d: string) => build({...f.opts, now: new Date(`2026-12-${d}T00:00:00Z`)});
    const d1 = await day('04');
    assert.match(String(d1.notes?.threats), /shrank.*kept previous/);
    assert.equal(d1.warnings?.length, 1);
    const d1b = await day('04'); // same day again does not count twice
    assert.match(String(d1b.notes?.threats), /shrank/);
    await day('05');
    const d3 = await day('06');
    assert.equal(SHRINK_ACCEPT_DAYS, 3);
    assert.match(String(d3.notes?.threats), /accepted after 3 days/);
    const m = JSON.parse(await readFile(join(f.out, 'v1', 'manifest.json'), 'utf8'));
    assert.equal(m.categories.find((c: {id: string}) => c.id === 'threats').count, 60_000);
    // Vendor list 20 -> 6 entries: a normal edit for a small list, accepted at once.
    await f.write('native.samsung', Array.from({length: 6}, (_, i) => `t${i}.samsung.com`));
    const small = await day('07');
    assert.equal(small.notes?.['native-samsung'], undefined);
  } finally { await rm(f.dir, {recursive: true, force: true}); }
});

test('plain lists carry licence and change notes; build script and consistent signatures are published', async () => {
  const f = await fixture();
  try {
    await build(f.opts);
    const dir = join(f.out, 'v1');
    const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    const text = gunzipSync(await readFile(join(dir, m.categories[0].text))).toString();
    assert.match(text, /^# NetScope blocklist: ads-multi\n# Source: HaGeZi DNS Blocklists, multi-onlydomains.txt, version 2026\.1217\.1/);
    assert.match(text, /GNU GPL v3\.0/);
    assert.match(text, /Modified by NetScope on \d{4}-\d{2}-\d{2}/);
    assert.deepEqual(m.buildSource, ['source/blocklists.mjs', 'source/keygen.mjs']);
    assert.match(await readFile(join(dir, 'source', 'blocklists.mjs'), 'utf8'), /export async function build/);
    const bundle = JSON.parse(await readFile(join(dir, 'manifest.bundle.json'), 'utf8'));
    assert.deepEqual(Buffer.from(bundle.manifest, 'base64'), await readFile(join(dir, 'manifest.json')));
    assert.deepEqual(Buffer.from(bundle.signature, 'base64'), await readFile(join(dir, 'manifest.sig')));
    // A torn earlier publish (manifest.json newer than the bundle) is repaired on the next run.
    await writeFile(join(dir, 'manifest.bundle.json'), JSON.stringify({manifest: Buffer.from('{}').toString('base64'), signature: '', keyId: 'x'}));
    const again = await build(f.opts);
    assert.equal(again.changed, true);
    const fixed = JSON.parse(await readFile(join(dir, 'manifest.bundle.json'), 'utf8'));
    assert.deepEqual(Buffer.from(fixed.manifest, 'base64'), await readFile(join(dir, 'manifest.json')));
  } finally { await rm(f.dir, {recursive: true, force: true}); }
});

test('without a signing key nothing is published', async () => {
  const f = await fixture();
  try {
    const result = await build({...f.opts, keyPath: join(f.keys, 'missing.pem')});
    assert.equal(result.ok, false);
    assert.match(String(result.error), /no signing key/);
    await assert.rejects(readFile(join(f.out, 'v1', 'manifest.json')));
  } finally { await rm(f.dir, {recursive: true, force: true}); }
});

test('keygen never overwrites, restores from the encrypted backup, rejects bad passphrases', async () => {
  const f = await fixture();
  try {
    const keyId = /keyId=(\w+)/.exec(f.created)![1];
    assert.ok(f.created.startsWith('CREATED'));
    assert.ok(!f.created.includes('BEGIN PRIVATE KEY'), 'plain private key never printed');
    const backup = f.created.slice(f.created.indexOf(BACKUP_START) + BACKUP_START.length, f.created.indexOf(BACKUP_END)).trim();
    assert.match(backup, /BEGIN ENCRYPTED PRIVATE KEY/);
    const again = await keygen({dir: f.keys, input: 'another passphrase here\n'});
    assert.match(again, new RegExp(`^EXISTS keyId=${keyId}`));
    assert.ok(!again.includes(BACKUP_START));
    await assert.rejects(keygen({dir: f.keys, input: `correct horse battery staple\n${backup}\n`, restore: true}), /already exists/);
    await rm(join(f.keys, 'blocklist.pem'));
    await assert.rejects(keygen({dir: f.keys, input: `wrong passphrase!!\n${backup}\n`, restore: true}));
    await assert.rejects(keygen({dir: f.keys, input: 'only 15 chars!!\n'}), /at least 16/);
    const restored = await keygen({dir: f.keys, input: `correct horse battery staple\n${backup}\n`, restore: true});
    assert.match(restored, new RegExp(`^RESTORED keyId=${keyId}`));
  } finally { await rm(f.dir, {recursive: true, force: true}); }
});

test('blocklist download jobs exist only when BLOCKLIST_DIR is set', () => {
  assert.equal(jobs({}).filter((j) => j.name.startsWith('bl-')).length, 0);
  const list = jobs({BLOCKLIST_DIR: '/blocklists'}).filter((j) => j.name.startsWith('bl-'));
  assert.equal(list.length, CATEGORIES.length + 1);
  assert.ok(list.every((j) => j.url.startsWith('https://raw.githubusercontent.com/hagezi/dns-blocklists/main/')));
});
