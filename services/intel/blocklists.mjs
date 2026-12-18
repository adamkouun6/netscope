// Blocklist builder for the NetScope Android app.
// Downloads are done by sync.mjs (validated, atomic). This module turns the raw lists into
// per-category files, subtracts the allowlist, applies safety checks, signs a manifest and
// publishes everything into BLOCKLIST_DIR/v1.
//
// Matching rule (wildcard): an entry blocks the domain itself and all its subdomains.
// The app hashes the queried name and each parent suffix and looks them up.
//
// Binary category format (.bin.gz, gzip of):
//   "NSBL" | u8 format=1 | 3 bytes zero | u32 BE count | count x i64 BE
//   Each i64 is the first 8 bytes of SHA-256(lowercase ASCII domain) read as a signed
//   big-endian integer; values are sorted ascending as SIGNED (java.util.Arrays.binarySearch).
import {createHash, createPrivateKey, createPublicKey, sign} from 'node:crypto';
import {mkdir, readFile, readdir, rename, stat, unlink, writeFile} from 'node:fs/promises';
import {domainToASCII, fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';

export const FORMAT = 1;
const HAGEZI = 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/';
const HAGEZI_HOME = 'https://github.com/hagezi/dns-blocklists';
const GPL = {id: 'GPL-3.0', url: 'https://www.gnu.org/licenses/gpl-3.0.html', file: 'LICENSE-GPL-3.0.txt'};

const native = (id, file, uk, en) => ({id: `native-${id}`, group: 'native', file, default: false, name: {uk, en}});

/** Published categories. `default` = enabled on a fresh install of the app. */
export const CATEGORIES = [
  {id: 'ads-light', group: 'ads', file: 'light', default: false, name: {uk: 'Реклама й трекери · легкий', en: 'Ads & trackers · light'}},
  {id: 'ads-multi', group: 'ads', file: 'multi', default: true, name: {uk: 'Реклама й трекери · стандарт', en: 'Ads & trackers · standard'}},
  {id: 'ads-pro', group: 'ads', file: 'pro', default: false, name: {uk: 'Реклама й трекери · посилений', en: 'Ads & trackers · strict'}},
  {id: 'threats', group: 'threats', file: 'tif.medium', default: true, name: {uk: 'Загрози: фішинг, шахрайство, шкідливі сайти', en: 'Threats: phishing, scams, malware'}},
  native('samsung', 'native.samsung', 'Трекери Samsung', 'Samsung trackers'),
  native('xiaomi', 'native.xiaomi', 'Трекери Xiaomi', 'Xiaomi trackers'),
  native('huawei', 'native.huawei', 'Трекери Huawei', 'Huawei trackers'),
  native('oppo-realme', 'native.oppo-realme', 'Трекери OPPO і Realme', 'OPPO & Realme trackers'),
  native('vivo', 'native.vivo', 'Трекери Vivo', 'Vivo trackers'),
  native('tiktok', 'native.tiktok', 'Трекери TikTok', 'TikTok trackers'),
  native('apple', 'native.apple', 'Трекери Apple', 'Apple trackers'),
  native('windows', 'native.winoffice', 'Телеметрія Windows і Office', 'Windows & Office telemetry'),
  native('lgwebos', 'native.lgwebos', 'Трекери LG webOS', 'LG webOS trackers'),
].map((c) => ({...c, url: `${HAGEZI}${c.file}-onlydomains.txt`, raw: `bl-${c.file}.txt`}));

/** Minimum plausible entry counts per group; a smaller download is treated as broken. */
const MIN_ENTRIES = {ads: 20_000, threats: 50_000, native: 5};
export const LICENSE_SOURCE = {url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/LICENSE', raw: 'bl-LICENSE.txt'};

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** Lowercase, punycode, strip wildcard/dots; null if not a valid registrable-looking name. */
export function normalizeDomain(input) {
  let d = String(input).trim().toLowerCase();
  if (d.startsWith('*.')) d = d.slice(2);
  d = d.replace(/^\.+|\.+$/g, '');
  if (!d || d.length > 253) return null;
  if (/[^\x00-\x7f]/.test(d)) d = domainToASCII(d);
  if (!d) return null;
  const labels = d.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  if (/^\d+$/.test(labels.at(-1))) return null; // IPv4 address, not a domain
  return d;
}

/** Parse a Hagezi "onlydomains" file (or any one-domain-per-line list). */
export function parseList(text) {
  const out = new Set();
  /** @type {Record<string, string>} */
  const meta = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#') || line.startsWith('!')) {
      const m = /^#\s*(Version|Last modified|Number of entries):\s*(.+)$/i.exec(line);
      if (m) meta[m[1].toLowerCase()] = m[2].trim().slice(0, 60);
      continue;
    }
    const d = normalizeDomain(line.split(/\s+/)[0]);
    if (d) out.add(d);
  }
  return {domains: out, meta};
}

export function parseAllowlist(text) {
  return parseList(text).domains;
}

const parents = (d) => { const r = []; let i = d.indexOf('.'); while (i !== -1 && d.indexOf('.', i + 1) !== -1) { r.push(d.slice(i + 1)); i = d.indexOf('.', i + 1); } return r; };

/**
 * Remove entries that would block an allowlisted name: the name itself and its parents (a
 * wildcard entry for a parent covers it). Subdomains are NOT protected, so trackers such as
 * matomo.<bank>.ua stay blocked; list each host that must work explicitly. Returns removed entries.
 */
export function applyAllowlist(domains, allow) {
  const removed = [];
  for (const a of allow) for (const d of [a, ...parents(a)]) if (domains.delete(d)) removed.push(d);
  return removed.sort();
}

/** Drop entries already covered by a listed parent (wildcard semantics make them redundant). */
export function compact(domains) {
  for (const d of domains) if (parents(d).some((p) => domains.has(p))) domains.delete(d);
  return domains;
}

export function hash64(domain) {
  return createHash('sha256').update(domain, 'ascii').digest().readBigInt64BE(0);
}

export function encodeBinary(domains) {
  const values = new BigInt64Array(domains.size);
  let i = 0;
  for (const d of domains) values[i++] = hash64(d);
  values.sort();
  let n = 0; // drop (astronomically unlikely) duplicate hashes so binary search stays exact
  for (let j = 0; j < values.length; j++) if (j === 0 || values[j] !== values[j - 1]) values[n++] = values[j];
  const buf = Buffer.alloc(12 + n * 8);
  buf.write('NSBL', 0, 'ascii');
  buf.writeUInt8(FORMAT, 4);
  buf.writeUInt32BE(n, 8);
  for (let j = 0; j < n; j++) buf.writeBigInt64BE(values[j], 12 + j * 8);
  return buf;
}

/** Inverse of encodeBinary for tests and for the app's reference implementation. */
export function decodeBinary(buf) {
  if (buf.toString('ascii', 0, 4) !== 'NSBL' || buf.readUInt8(4) !== FORMAT) throw new Error('bad header');
  const n = buf.readUInt32BE(8);
  if (buf.length !== 12 + n * 8) throw new Error('bad length');
  const values = new BigInt64Array(n);
  for (let j = 0; j < n; j++) values[j] = buf.readBigInt64BE(12 + j * 8);
  return values;
}

/**
 * Names the app hashes for one DNS query: the name and every parent with at least two labels.
 * Deliberately NO label validation: DNS resolves names with "_" or long labels, and a strict
 * check would let them bypass the list. Queries arrive in ASCII (IDN already punycode).
 */
export function queryCandidates(name) {
  const d = String(name).toLowerCase().replace(/\.+$/, '');
  if (!d || d.length > 253 || d.startsWith('.') || d.includes('..')) return [];
  const out = [d];
  let i = d.indexOf('.');
  while (i !== -1 && d.indexOf('.', i + 1) !== -1) { out.push(d.slice(i + 1)); i = d.indexOf('.', i + 1); }
  return out;
}

/** Reference lookup: what the app does for each DNS query. */
export function blocks(values, name) {
  for (const candidate of queryCandidates(name)) {
    const h = hash64(candidate);
    let lo = 0, hi = values.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (values[mid] < h) lo = mid + 1; else if (values[mid] > h) hi = mid - 1; else return true; }
  }
  return false;
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

export function keyIdOf(publicKey) {
  return sha256(createPublicKey(publicKey).export({type: 'spki', format: 'der'})).slice(0, 16);
}

/**
 * Safety checks before replacing a published category. Returns a reason string to keep the
 * previous version, or null if the new build is acceptable.
 */
export function rejectReason(category, count, previousCount) {
  const min = MIN_ENTRIES[category.group] ?? 1;
  if (count < min) return `too few entries (${count} < ${min})`;
  // Small lists (vendor trackers) change by large fractions in normal edits: only the minimum applies.
  if (previousCount >= 1000 && count < previousCount * 0.7) return `shrank more than 30% (${previousCount} -> ${count})`;
  return null;
}

/** Days a shrink must persist (with a stable size) before it is accepted as a real upstream change. */
export const SHRINK_ACCEPT_DAYS = 3;

async function readJson(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } }
async function exists(path) { try { await stat(path); return true; } catch { return false; } }
async function atomicWrite(path, data) { await writeFile(`${path}.tmp`, data, {mode: 0o644}); await rename(`${path}.tmp`, path); }

/**
 * Build and publish. `rawDir` holds the downloaded bl-*.txt files, `outDir` is the public root
 * (BLOCKLIST_DIR); files go to outDir/v1. Without a signing key nothing is published.
 * @param {{rawDir: string, outDir: string, keyPath: string, allowlistPath: string, now?: Date, log?: (m: string) => void}} o
 */
export async function build(o) {
  const log = o.log ?? (() => {});
  const now = o.now ?? new Date();
  let keyPem;
  try { keyPem = await readFile(o.keyPath, 'utf8'); } catch { return {ok: false, error: 'no signing key (run blocklist-keygen)'}; }
  const privateKey = createPrivateKey(keyPem);
  const keyId = keyIdOf(privateKey);
  const dir = join(o.outDir, 'v1');
  await mkdir(dir, {recursive: true});
  const previous = await readJson(join(dir, 'manifest.json'));
  const prevById = new Map((previous?.categories ?? []).map((c) => [c.id, c]));
  const allow = parseAllowlist(await readFile(o.allowlistPath, 'utf8'));
  // Private build state (not published): shrink streaks and when files stopped being referenced.
  const statePath = join(o.rawDir, 'blocklists-state.json');
  const state = {rejected: {}, unreferencedSince: {}, ...(await readJson(statePath) ?? {})};
  const today = now.toISOString().slice(0, 10);
  /** @type {string[]} */
  const warnings = [];

  const categories = [];
  /** @type {Record<string, string>} */
  const notes = {};
  for (const category of CATEGORIES) {
    const prev = prevById.get(category.id);
    let text;
    try { text = await readFile(join(o.rawDir, category.raw), 'utf8'); } catch { text = null; }
    if (text === null) {
      if (prev) { categories.push(prev); notes[category.id] = 'source missing, kept previous'; }
      else notes[category.id] = 'source missing';
      continue;
    }
    const {domains, meta} = parseList(text);
    const removed = applyAllowlist(domains, allow);
    compact(domains);
    let reason = rejectReason(category, domains.size, prev?.count);
    if (reason?.startsWith('shrank')) {
      // A shrink that stays at a similar size on SHRINK_ACCEPT_DAYS different days is a real upstream change.
      const st = state.rejected[category.id];
      const similar = st && Math.abs(domains.size - st.count) <= st.count * 0.1;
      const streak = similar ? (st.lastDay === today ? st.streak : st.streak + 1) : 1;
      state.rejected[category.id] = {count: domains.size, streak, lastDay: today};
      if (streak >= SHRINK_ACCEPT_DAYS) { reason = null; notes[category.id] = `shrink accepted after ${streak} days (${prev?.count} -> ${domains.size})`; }
    }
    if (reason) {
      notes[category.id] = `${reason}${prev ? ', kept previous' : ''}`;
      warnings.push(`${category.id}: ${notes[category.id]}`);
      if (prev) categories.push(prev);
      continue;
    }
    delete state.rejected[category.id];
    const bin = gzipSync(encodeBinary(domains), {level: 9});
    const listName = `${category.file}-onlydomains.txt`;
    const head = [
      `# NetScope blocklist: ${category.id}`,
      `# Source: HaGeZi DNS Blocklists, ${listName}${meta.version ? `, version ${meta.version}` : ''} (${HAGEZI_HOME})`,
      '# License: GNU GPL v3.0 (see LICENSE-GPL-3.0.txt). Copyright of the list: HaGeZi and contributors.',
      `# Modified by NetScope on ${today}: allowlisted names and their parents removed (allowlist.txt),`,
      '#   entries covered by a listed parent removed, names lowercased/punycode. Build script: source/blocklists.mjs',
      '# Syntax: one domain per line; each entry also covers all its subdomains.',
    ].join('\n');
    const txt = gzipSync(Buffer.from(`${head}\n${[...domains].sort().join('\n')}\n`), {level: 9});
    const tag = sha256(bin).slice(0, 12);
    const file = `${category.id}-${tag}.bin.gz`, textFile = `${category.id}-${tag}.txt.gz`;
    if (!(await exists(join(dir, file)))) await atomicWrite(join(dir, file), bin);
    if (!(await exists(join(dir, textFile)))) await atomicWrite(join(dir, textFile), txt);
    categories.push({
      id: category.id, group: category.group, default: category.default, name: category.name,
      count: domains.size, file, bytes: bin.length, sha256: sha256(bin), text: textFile,
      source: {name: 'HaGeZi DNS Blocklists', url: HAGEZI_HOME, list: listName, version: meta.version ?? null, license: GPL.id},
    });
    if (removed.length) notes[category.id] = `allowlist removed ${removed.length}: ${removed.slice(0, 5).join(', ')}`;
  }
  if (!categories.length) { await writeState(statePath, state); return {ok: false, error: 'no categories', notes, warnings}; }
  for (const c of CATEGORIES) if (c.default && !categories.some((x) => x.id === c.id)) warnings.push(`${c.id}: default category not published yet`);

  let license = await readFile(join(o.rawDir, LICENSE_SOURCE.raw)).catch(() => null);
  if (license) await atomicWrite(join(dir, GPL.file), license);
  const publicPem = String(createPublicKey(privateKey).export({type: 'spki', format: 'pem'}));
  if (!(await exists(join(dir, `signing-key-${keyId}.pem`)))) await atomicWrite(join(dir, `signing-key-${keyId}.pem`), publicPem);
  const allowText = [...allow].sort().join('\n') + '\n';
  await atomicWrite(join(dir, 'allowlist.txt'), allowText);
  // GPL: the build script is part of the Corresponding Source of the hashed (.bin.gz) form.
  await mkdir(join(dir, 'source'), {recursive: true});
  for (const name of ['blocklists.mjs', 'keygen.mjs']) {
    const code = await readFile(fileURLToPath(new URL(`./${name}`, import.meta.url))).catch(() => null);
    if (code) await atomicWrite(join(dir, 'source', name), code);
  }

  const manifest = {
    format: FORMAT, keyId, generatedAt: now.toISOString(),
    version: now.toISOString().replace(/\D/g, '').slice(0, 12),
    match: 'wildcard-sha256-64',
    license: {id: GPL.id, url: GPL.url, file: (license || await exists(join(dir, GPL.file))) ? GPL.file : null},
    allowlist: {file: 'allowlist.txt', sha256: sha256(Buffer.from(allowText))},
    buildSource: ['source/blocklists.mjs', 'source/keygen.mjs'],
    publicKey: `signing-key-${keyId}.pem`,
    categories,
  };
  const body = Buffer.from(JSON.stringify(manifest, null, 1));
  // Unchanged content: keep the old manifest (and its version) so phones see a 304.
  // Compared with the published bundle (what phones read), so a half-finished earlier publish is redone.
  const bundled = await readJson(join(dir, 'manifest.bundle.json'));
  let published = null;
  try { published = bundled ? JSON.parse(Buffer.from(bundled.manifest, 'base64').toString()) : null; } catch { published = null; }
  const strip = (m) => JSON.stringify({...m, generatedAt: 0, version: 0});
  const same = Boolean(published && previous && strip(published) === strip(manifest) && strip(previous) === strip(manifest));
  if (!same) {
    const signature = sign('sha256', body, {key: privateKey, dsaEncoding: 'der'});
    // The app reads manifest.bundle.json: manifest bytes and signature in ONE atomically replaced
    // file, so it can never pair a new manifest with an old signature. manifest.json/.sig are the
    // same content for people and tools.
    const bundle = JSON.stringify({manifest: body.toString('base64'), signature: signature.toString('base64'), keyId});
    await atomicWrite(join(dir, 'manifest.bundle.json'), bundle);
    await atomicWrite(join(dir, 'manifest.sig'), signature);
    await atomicWrite(join(dir, 'manifest.json'), body);
    log(`blocklists: published ${categories.length} categories, version ${manifest.version}`);
  }
  await prune(dir, new Set(categories.flatMap((c) => [c.file, c.text])), now, state);
  await writeState(statePath, state);
  for (const w of warnings) log(`blocklists warning: ${w}`);
  return {ok: true, changed: !same, version: same ? previous.version : manifest.version, keyId, notes, warnings};
}

async function writeState(path, state) { await atomicWrite(path, JSON.stringify(state)); }

/**
 * Delete category files 3 days after they stopped being referenced (phones may still hold the
 * previous bundle), and stale *.tmp files left by an interrupted write.
 */
async function prune(dir, keep, now, state) {
  const since = state.unreferencedSince;
  const names = await readdir(dir);
  for (const name of names) {
    if (name.endsWith('.tmp')) {
      const info = await stat(join(dir, name)).catch(() => null);
      if (info && now.getTime() - info.mtimeMs > 3600_000) await unlink(join(dir, name)).catch(() => {});
      continue;
    }
    if (!/\.(bin|txt)\.gz$/.test(name)) continue; // signing-key-*.pem and the rest are kept
    if (keep.has(name)) { delete since[name]; continue; }
    since[name] ??= now.toISOString();
    if (now.getTime() - Date.parse(since[name]) > 3 * 86400_000) {
      await unlink(join(dir, name)).catch(() => {});
      delete since[name];
    }
  }
  for (const name of Object.keys(since)) if (!names.includes(name)) delete since[name];
}
