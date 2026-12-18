// intel-sync: keeps local copies of public datasets for NetScope.
// Files are validated, then replaced atomically (write to .tmp, rename). A failed download keeps the old file.
import {mkdir, readFile, rename, stat, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseAsns, parseDrop, parseTag, parseTor, TAGS} from './data.mjs';
import {build, CATEGORIES, LICENSE_SOURCE, parseList} from './blocklists.mjs';

const HOUR = 3600, DAY = 86400;
const contact = /^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]+$/.test(process.env.OPERATOR_EMAIL || '')
  ? process.env.OPERATOR_EMAIL : 'netscope6@zohomail.eu';
export const USER_AGENT = `NetScope bgp.tools - ${contact}`;
const MMDB_MARKER = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com')]);

export function validators() {
  return {
    tor: (text) => parseTor(text).size >= 100,
    drop: (text) => {
      const meta = text.trim().split(/\r?\n/).at(-1);
      try { return JSON.parse(meta).type === 'metadata' && parseDrop(text).length >= 50; } catch { return false; }
    },
    dropV6: (text) => {
      const meta = text.trim().split(/\r?\n/).at(-1);
      try { return JSON.parse(meta).type === 'metadata'; } catch { return false; }
    },
    asns: (text) => parseAsns(text).size >= 10_000,
    tag: (text) => text.trim() === '' || parseTag(text).size >= 1,
    blocklist: (text) => text.includes('# Title:') && parseList(text).domains.size >= 1,
    license: (text) => text.includes('GNU GENERAL PUBLIC LICENSE') && text.length > 20_000,
    mmdb: (buf) => buf.length > 1_000_000 && buf.subarray(Math.max(0, buf.length - 200_000)).includes(MMDB_MARKER),
  };
}

/** @param {Record<string, string | undefined>} [env] */
export function jobs(env = process.env) {
  const v = validators();
  const ua = {'User-Agent': USER_AGENT};
  const list = [
    {name: 'tor', every: HOUR, url: 'https://check.torproject.org/torbulkexitlist', file: 'tor-exits.txt', max: 1 << 20, check: v.tor},
    {name: 'drop-v4', every: DAY, url: 'https://www.spamhaus.org/drop/drop_v4.json', file: 'drop_v4.json', max: 4 << 20, check: v.drop},
    {name: 'drop-v6', every: DAY, url: 'https://www.spamhaus.org/drop/drop_v6.json', file: 'drop_v6.json', max: 4 << 20, check: v.dropV6},
    {name: 'bgp-asns', every: DAY, url: 'https://bgp.tools/asns.csv', file: 'bgp-asns.csv', max: 32 << 20, headers: ua, check: v.asns},
    ...TAGS.map((tag) => ({name: `bgp-tag-${tag}`, every: DAY, url: `https://bgp.tools/tags/${tag}.csv`, file: `bgp-tag-${tag}.csv`, max: 4 << 20, headers: ua, check: v.tag})),
  ];
  if (env.BLOCKLIST_DIR) {
    for (const c of CATEGORIES) list.push({name: `bl-${c.id}`, every: DAY, url: c.url, file: c.raw, max: 64 << 20, timeout: 120_000, check: v.blocklist, blocklist: true});
    list.push({name: 'bl-license', every: 30 * DAY, url: LICENSE_SOURCE.url, file: LICENSE_SOURCE.raw, max: 1 << 20, check: v.license, blocklist: true});
  }
  if (env.IPINFO_LITE_TOKEN) list.push({
    name: 'ipinfo-lite', every: DAY, binary: true, timeout: 600_000, max: 512 << 20, check: v.mmdb, file: 'ipinfo_lite.mmdb',
    url: `https://ipinfo.io/data/ipinfo_lite.mmdb?token=${encodeURIComponent(env.IPINFO_LITE_TOKEN)}`,
  });
  return list;
}

async function download(job) {
  const response = await fetch(job.url, {headers: job.headers, redirect: 'follow', signal: AbortSignal.timeout(job.timeout ?? 60_000)});
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > job.max) throw new Error('file too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function runJob(job, dir) {
  const buf = await download(job);
  const ok = job.binary ? job.check(buf) : job.check(buf.toString('utf8'));
  if (!ok) throw new Error('validation failed');
  const target = join(dir, job.file), tmp = `${target}.tmp`;
  await writeFile(tmp, buf, {mode: 0o644});
  await rename(tmp, target);
  return buf.length;
}

async function age(path) {
  try { return (Date.now() - (await stat(path)).mtimeMs) / 1000; } catch { return Infinity; }
}

async function readStatus(dir) {
  try { return JSON.parse(await readFile(join(dir, 'status.json'), 'utf8')); } catch { return {}; }
}

/**
 * @param {string} dir
 * @param {Record<string, string | undefined>} [env]
 * @param {(message: string) => void} [log]
 */
export async function tick(dir, env = process.env, log = console.log) {
  const status = await readStatus(dir);
  let blocklistsChanged = false;
  for (const job of jobs(env)) {
    const prev = status[job.name] || {};
    // Back off after failures: retry in 1/4 of the interval (at least 10 min), never more often.
    const failedAgo = prev.failedAt ? (Date.now() - Date.parse(prev.failedAt)) / 1000 : Infinity;
    if (await age(join(dir, job.file)) < job.every || failedAgo < Math.max(600, job.every / 4)) continue;
    try {
      const bytes = await runJob(job, dir);
      status[job.name] = {ok: true, at: new Date().toISOString(), bytes};
      log(`${job.name}: ok ${bytes} bytes`);
      if (job.blocklist) blocklistsChanged = true;
    } catch (error) {
      // Never print the URL: it can contain a token.
      status[job.name] = {...prev, ok: false, failedAt: new Date().toISOString(), error: String(error?.message || error).slice(0, 120)};
      log(`${job.name}: failed (${status[job.name].error})`);
      await unlink(join(dir, `${job.file}.tmp`)).catch(() => {});
    }
  }
  if (env.BLOCKLIST_DIR) {
    const prev = status.blocklists || {};
    const due = blocklistsChanged || !prev.ok || (Date.now() - Date.parse(prev.at || 0)) / 1000 >= DAY;
    const failedAgo = prev.failedAt ? (Date.now() - Date.parse(prev.failedAt)) / 1000 : Infinity;
    const keyPath = env.BLOCKLIST_KEY || '/keys/blocklist.pem';
    // A key installed after the last failure (blocklist-keygen) triggers a build right away.
    const keyNewer = prev.failedAt ? await stat(keyPath).then((st) => st.mtimeMs > Date.parse(prev.failedAt), () => false) : false;
    if (due && (blocklistsChanged || keyNewer || failedAgo >= 3600)) {
      try {
        const result = await build({
          rawDir: dir, outDir: env.BLOCKLIST_DIR, log,
          keyPath,
          allowlistPath: env.BLOCKLIST_ALLOWLIST || new URL('./allowlist.txt', import.meta.url).pathname,
        });
        status.blocklists = result.ok
          ? {ok: true, at: new Date().toISOString(), version: result.version, keyId: result.keyId, notes: result.notes, warnings: result.warnings}
          : {...prev, ok: false, failedAt: new Date().toISOString(), error: result.error, notes: result.notes};
        if (!result.ok) log(`blocklists: ${result.error}`);
      } catch (error) {
        status.blocklists = {...prev, ok: false, failedAt: new Date().toISOString(), error: String(error?.message || error).slice(0, 120)};
        log(`blocklists: failed (${status.blocklists.error})`);
      }
    }
  }
  await writeFile(join(dir, 'status.json.tmp'), JSON.stringify(status, null, 1));
  await rename(join(dir, 'status.json.tmp'), join(dir, 'status.json'));
  return status;
}

async function main() {
  const dir = process.env.INTEL_DIR || '/intel';
  await mkdir(dir, {recursive: true});
  log(`intel-sync started, dir=${dir}, ipinfo=${process.env.IPINFO_LITE_TOKEN ? 'on' : 'off'}, blocklists=${process.env.BLOCKLIST_DIR ? 'on' : 'off'}`);
  for (;;) {
    try { await tick(dir); } catch (error) { log(`tick failed: ${error?.message || error}`); }
    await new Promise((resolve) => setTimeout(resolve, 5 * 60_000));
  }
}
function log(message) { console.log(`${new Date().toISOString()} ${message}`); }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error) => { log(`fatal: ${error?.message || error}`); process.exit(1); });
