// Read-only access to datasets that intel-sync keeps in INTEL_DIR.
// Every reader returns null/[] when a file is missing, so pages degrade instead of failing.
import {readFileSync, statSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import ipaddr from 'ipaddr.js';

export const TAGS = ['cdn', 'vpsh', 'vpn', 'tor', 'anycast', 'ddosm', 'mobile', 'gov', 'uni'];
const RECHECK_MS = 60_000;
const cache = new Map();

export function intelDir() {
  return process.env.INTEL_DIR || join('data', 'intel');
}

export function resetIntelCache() { cache.clear(); }

function load(name, parse) {
  const now = Date.now();
  const entry = cache.get(name);
  if (entry && now - entry.checkedAt < RECHECK_MS) return entry.value;
  try {
    const path = join(/* turbopackIgnore: true */ intelDir(), name);
    const info = statSync(/* turbopackIgnore: true */ path);
    const version = `${info.mtimeMs}-${info.size}`;
    if (entry && entry.version === version) { entry.checkedAt = now; return entry.value; }
    const value = parse(readFileSync(/* turbopackIgnore: true */ path, 'utf8'));
    cache.set(name, {checkedAt: now, version, value});
    return value;
  } catch {
    // Keep the last good copy if the file is briefly unreadable.
    const value = entry?.value ?? null;
    cache.set(name, {checkedAt: now, version: entry?.version ?? null, value});
    return value;
  }
}

/** Minimal RFC 4180 line parser: quoted fields, doubled quotes. Slices instead of appending per character. */
export function csvLine(line) {
  const out = [];
  let i = 0;
  const n = line.length;
  while (i <= n) {
    if (line.charCodeAt(i) === 34) { // opening quote
      let value = '', from = i + 1;
      for (;;) {
        const q = line.indexOf('"', from);
        if (q === -1) { value += line.slice(from); i = n + 1; break; }
        value += line.slice(from, q);
        if (line.charCodeAt(q + 1) === 34) { value += '"'; from = q + 2; continue; }
        i = q + 1;
        break;
      }
      out.push(flat(value));
      const comma = line.indexOf(',', i);
      if (comma === -1) break;
      i = comma + 1;
      if (i === n) { out.push(''); break; }
    } else {
      const comma = line.indexOf(',', i);
      if (comma === -1) { out.push(line.slice(i)); break; }
      out.push(line.slice(i, comma));
      i = comma + 1;
      if (i === n) { out.push(''); break; }
    }
  }
  return out;
}

/** Copy a string so it does not keep the whole downloaded file (or a rope) alive in long-lived maps. */
const flat = (value) => (' ' + value).slice(1);
const classes = new Map();
const intern = (value) => { let v = classes.get(value); if (v === undefined) { v = flat(value); classes.set(v, v); } return v; };

function asnNumber(value) {
  const m = /^AS(\d{1,10})$/i.exec(String(value).trim());
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 && n < 4294967296 ? n : null;
}

export function parseTor(text) {
  const set = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !ipaddr.isValid(line)) continue;
    set.add(ipaddr.process(line).toString());
  }
  return set;
}

export function parseDrop(text) {
  const ranges = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let row;
    try { row = JSON.parse(raw); } catch { continue; }
    if (!row || row.type || typeof row.cidr !== 'string') continue;
    try {
      const [addr, bits] = ipaddr.parseCIDR(row.cidr);
      ranges.push({range: [addr, bits], cidr: row.cidr, sblid: typeof row.sblid === 'string' ? row.sblid.slice(0, 20) : null});
    } catch { /* skip malformed entry */ }
  }
  return ranges;
}

export function parseAsns(text) {
  const map = new Map();
  for (const raw of text.split(/\r?\n/)) {
    if (!/^AS\d/i.test(raw)) continue;
    const [asn, name, klass] = csvLine(raw);
    const n = asnNumber(asn);
    if (n) map.set(n, {name: flat((name || '').slice(0, 200)), class: intern((klass || 'Unknown').slice(0, 40))});
  }
  return map;
}

export function parseTag(text) {
  const set = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const n = asnNumber(csvLine(raw)[0]);
    if (n) set.add(n);
  }
  return set;
}

/** true/false when the Tor list is available, null when it is not. */
export function torExit(ip) {
  const set = load('tor-exits.txt', parseTor);
  if (!set || !ipaddr.isValid(ip)) return null;
  return set.has(ipaddr.process(ip).toString());
}

/** Matching DROP entry, null if not listed, undefined if no DROP data. */
export function dropFor(ip) {
  if (!ipaddr.isValid(ip)) return null;
  const addr = ipaddr.process(ip);
  const ranges = load(addr.kind() === 'ipv6' ? 'drop_v6.json' : 'drop_v4.json', parseDrop);
  if (!ranges) return undefined;
  for (const r of ranges) {
    if (r.range[0].kind() === addr.kind() && addr.match(r.range)) return {cidr: r.cidr, sblid: r.sblid};
  }
  return null;
}

export function asnInfo(asn) {
  const map = load('bgp-asns.csv', parseAsns);
  return map?.get(Number(asn)) ?? null;
}

export function asnTags(asn) {
  const n = Number(asn);
  return TAGS.filter((tag) => load(`bgp-tag-${tag}.csv`, parseTag)?.has(n));
}

export function ipinfoPath() {
  const path = join(/* turbopackIgnore: true */ intelDir(), 'ipinfo_lite.mmdb');
  return existsSync(path) ? path : null;
}

export function intelStatus() {
  return load('status.json', (text) => { try { return JSON.parse(text); } catch { return null; } });
}
