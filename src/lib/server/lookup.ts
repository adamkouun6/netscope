import { Resolver } from 'node:dns/promises';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { createConnection } from 'node:net';
import {
  DNS_TYPES,
  type DnsPropagationResolver,
  type DnsPropagationResult,
  type DnsResult,
  type DnsType,
  type EmailAuditResult,
  type WhoisResult,
} from '@/lib/contracts';
import { ApiFailure, cached, canonicalIp, domainName, observed, publicIp, saveCache, upstream } from './base';
import { dnssecFailed, unsignedZone, wire } from './dnssec';

type DnsRecord = { name: string; type: number; TTL: number; data: string };
type DohResponse = { Status: number; AD?: boolean; Answer?: DnsRecord[] };

const typeCodes: Record<DnsType, number> = {
  A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, DS: 43, DNSKEY: 48, HTTPS: 65, CAA: 257,
};
const DEFAULT_DNS_TYPES: DnsType[] = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'CAA'];
const statusNames: Record<number, string> = { 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED' };

const DOH_PROVIDERS = [
  { name: 'Cloudflare', ip: '1.1.1.1', url: 'https://cloudflare-dns.com/dns-query' },
  { name: 'Google Public DNS', ip: '8.8.8.8', url: 'https://dns.google/dns-query' },
  { name: 'Quad9', ip: '9.9.9.9', url: 'https://dns.quad9.net/dns-query' },
  { name: 'Alibaba / AliDNS', ip: '223.5.5.5', url: 'https://dns.alidns.com/dns-query' },
] as const;

async function queryDoh(endpoint: string, domain: string, type: DnsType) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ name: domain, type, do: 'true' }).toString();
  const data = await upstream<DohResponse>(url, { headers: { Accept: 'application/dns-json' } }, 2800, 64_000);
  if (!Number.isInteger(data.Status)) throw new Error('Invalid DNS response');
  const records = (data.Answer || []).slice(0, 80).map(({ name, type: recType, TTL, data: val }) => ({
    name, type: recType, ttl: TTL, data: val,
  }));
  const hasAnswer = records.some((record) => record.type === typeCodes[type]);
  const status = data.Status === 0 ? (hasAnswer || records.length > 0 ? 'OK' : 'NODATA') : statusNames[data.Status] || `RCODE ${data.Status}`;
  return { status, dnssec: data.AD === true ? 'Валідовано (AD)' : 'Невизначено', records };
}

async function nativeDns(domain: string, type: DnsType) {
  const resolver = new Resolver({ timeout: 1400, tries: 1 });
  try {
    let records: { name: string; type: number; ttl: number | null; data: string }[] = [];
    if (type === 'A' || type === 'AAAA') {
      const rows = type === 'A' ? await resolver.resolve4(domain, { ttl: true }) : await resolver.resolve6(domain, { ttl: true });
      records = rows.map(({ address, ttl }) => ({ name: domain, type: typeCodes[type], ttl, data: address }));
    } else if (['MX', 'TXT', 'NS', 'CNAME', 'SOA', 'CAA', 'SRV', 'PTR'].includes(type)) {
      const data = await resolver.resolve(domain, type as 'MX' | 'TXT' | 'NS' | 'CNAME' | 'SOA' | 'CAA' | 'SRV' | 'PTR');
      const values = Array.isArray(data) ? data : [data];
      records = values.map((row) => ({
        name: domain,
        type: typeCodes[type],
        ttl: null,
        data: typeof row === 'string' ? row : Array.isArray(row) ? row.join('') : JSON.stringify(row),
      }));
    } else {
      return { type, status: 'UNAVAILABLE', dnssec: 'Невизначено', records: [], source: 'Системний DNS' };
    }
    return { type, status: records.length ? 'OK' : 'NODATA', dnssec: 'Невизначено', records, source: 'Системний DNS' };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code || '';
    const status = ({ ENOTFOUND: 'NXDOMAIN', ENODATA: 'NODATA', ESERVFAIL: 'SERVFAIL', ETIMEOUT: 'TIMEOUT', EREFUSED: 'REFUSED' })[code] || 'UNAVAILABLE';
    return { type, status, dnssec: 'Невизначено', records: [], source: 'Системний DNS' };
  }
}

export async function dnsLookup(value: unknown, recordType: string | null): Promise<DnsResult> {
  const domain = domainName(value);
  const types: DnsType[] = !recordType || recordType === 'ALL'
    ? DEFAULT_DNS_TYPES
    : DNS_TYPES.filter((t) => t === recordType);
  if (!types.length) throw new ApiFailure(400, 'Непідтримуваний тип DNS-запису.');
  const key = `dns:v2:${domain}:${types.join(',')}`;
  const entry = await cached<DnsResult>(key);
  if (entry) return entry;

  let delegation: Promise<boolean> | undefined;
  const queries = await Promise.all(types.map(async (type) => {
    try {
      const res = await queryDoh(DOH_PROVIDERS[0].url, domain, type);
      if (res.dnssec === 'Невизначено') {
        if (res.status === 'SERVFAIL' && await dnssecFailed(domain, type)) res.dnssec = 'Помилка валідації';
        else if (res.status === 'OK' && !res.records.some(({ type }) => type === 5) && await (delegation ??= unsignedZone(domain))) res.dnssec = 'Непідписана делегація';
      }
      return { type, ...res, source: 'Cloudflare DoH' };
    } catch {
      return nativeDns(domain, type);
    }
  }));

  const result: DnsResult = {
    domain,
    observedAt: observed(),
    source: [...new Set(queries.map((query) => query.source))].join(' / '),
    queries,
  };
  if (queries.every((query) => query.status === 'OK')) {
    const ttl = Math.min(300, ...queries.flatMap((query) => query.records.map((record) => record.ttl ?? 60)));
    await saveCache(key, result, ttl);
  }
  return result;
}

export async function dnsPropagation(value: unknown, recordType: string | null): Promise<DnsPropagationResult> {
  const domain = domainName(value);
  const type = (DNS_TYPES.find((t) => t === recordType) || 'A') as DnsType;
  const cacheKey = `dns-prop:v2:${domain}:${type}`;
  const hit = await cached<DnsPropagationResult>(cacheKey);
  if (hit) return hit;

  const results: DnsPropagationResolver[] = await Promise.all(
    DOH_PROVIDERS.map(async (provider) => {
      const start = performance.now();
      try {
        const wireType = type === 'HTTPS' ? 'UNKNOWN_65' : type;
        const res = await wire(domain, wireType, provider.url);
        const records = [...new Set(res.answers.filter((r) => r.type === wireType).slice(0, 80).map(({ data }) => {
          if (typeof data === 'string') return data.replace(/\.$/, '');
          if (Buffer.isBuffer(data)) return data.toString('hex');
          if (Array.isArray(data)) return data.map((item) => Buffer.isBuffer(item) ? item.toString('utf8') : String(item)).join('');
          return JSON.stringify(data) || '';
        }))].sort();
        return {
          resolver: provider.name,
          ip: provider.ip,
          status: res.rcode === 'NOERROR' ? records.length ? 'OK' : 'NODATA' : res.rcode,
          ms: Math.round(performance.now() - start),
          records,
        };
      } catch (error) {
        return {
          resolver: provider.name,
          ip: provider.ip,
          status: error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'UNAVAILABLE',
          ms: Math.round(performance.now() - start),
          records: [],
        };
      }
    }),
  );

  const consistent = results.every(({ status }) => ['OK', 'NODATA', 'NXDOMAIN'].includes(status)) &&
    new Set(results.map(({ status, records }) => JSON.stringify([status, records]))).size === 1;
  const output: DnsPropagationResult = { domain, type, observedAt: observed(), consistent, results };
  await saveCache(cacheKey, output, 60);
  return output;
}

export function mailExchangers(result:PromiseSettledResult<EmailAuditResult['mx']>):Pick<EmailAuditResult,'mx'|'mxStatus'> {
  if (result.status === 'rejected') {
    return {mx:[],mxStatus:result.reason?.code==='ENODATA'?'missing':'unavailable'};
  }
  const rows=result.value;
  const mx=rows.filter(row=>row.exchange!=='' && row.exchange!=='.').sort((a,b)=>a.priority-b.priority);
  if (mx.length!==rows.length) {
    return {mx,mxStatus:rows.length===1 && rows[0].priority===0?'null':'invalid'};
  }
  return {mx,mxStatus:mx.length?'configured':'missing'};
}

export async function emailAudit(value: unknown, selector?: string | null): Promise<EmailAuditResult> {
  const domain = domainName(value);
  const resolver = new Resolver({ timeout: 2200, tries: 1 });

  const [mxRes, txtRes, dmarcRes] = await Promise.allSettled([
    resolver.resolveMx(domain),
    resolver.resolveTxt(domain),
    resolver.resolveTxt(`_dmarc.${domain}`),
  ]);



  const txtRows = txtRes.status === 'fulfilled' ? txtRes.value.map((parts) => parts.join('')) : [];
  const spfRecord = txtRows.find((row) => /^v=spf1\b/i.test(row.trim())) || null;
  const spfPolicy = spfRecord
    ? (spfRecord.includes('-all') ? 'Жорстка (-all)' : spfRecord.includes('~all') ? 'М’яка (~all)' : spfRecord.includes('?all') ? 'Нейтральна (?all)' : spfRecord.includes('+all') ? 'Небезпечна (+all)' : 'Нестандартна')
    : null;

  const dmarcRows = dmarcRes.status === 'fulfilled' ? dmarcRes.value.map((parts) => parts.join('')) : [];
  const dmarcRecord = dmarcRows.find((row) => /^v=DMARC1\b/i.test(row.trim())) || null;
  const dmarcPolicyMatch = dmarcRecord ? /\bp=([a-z]+)/i.exec(dmarcRecord)?.[1]?.toLowerCase() : null;
  const dmarcPolicy = dmarcPolicyMatch === 'reject'
    ? 'Відхилення (reject)'
    : dmarcPolicyMatch === 'quarantine'
      ? 'Карантин (quarantine)'
      : dmarcPolicyMatch === 'none'
        ? 'Тільки моніторинг (none)'
        : dmarcPolicyMatch || null;

  let dkim: EmailAuditResult['dkim'];
  if (selector && /^[a-z0-9._-]{1,63}$/i.test(selector.trim())) {
    const cleanSelector = selector.trim();
    try {
      const rows = await resolver.resolveTxt(`${cleanSelector}._domainkey.${domain}`);
      const record = rows.map((parts) => parts.join('')).find((r) => /v=DKIM1|p=/i.test(r)) || null;
      dkim = { selector: cleanSelector, present: !!record, record };
    } catch {
      dkim = { selector: cleanSelector, present: false, record: null };
    }
  }

  return {
    domain,
    observedAt: observed(),
    ...mailExchangers(mxRes),
    spf: { present: !!spfRecord, record: spfRecord, policy: spfPolicy },
    dmarc: { present: !!dmarcRecord, record: dmarcRecord, policy: dmarcPolicy },
    ...(dkim ? { dkim } : {}),
  };
}

// --- RDAP & Classic TCP Port 43 WHOIS ---

type Bootstrap = { services: [string[], string[]][] };
type RdapEntity = {
  roles?: string[];
  vcardArray?: [string, [string, Record<string, unknown>, string, unknown][]];
  entities?: RdapEntity[];
};
type RdapRaw = {
  ldhName?: string;
  handle?: string;
  name?: string;
  country?: string;
  startAddress?: string;
  endAddress?: string;
  cidr0_cidrs?: { v4prefix?: string; v6prefix?: string; length?: number }[];
  status?: string[];
  nameservers?: { ldhName?: string }[];
  events?: { eventAction?: string; eventDate?: string }[];
  entities?: RdapEntity[];
  secureDNS?: { delegationSigned?: boolean };
};

function vcardField(entity: RdapEntity | undefined, field: string): string | null {
  const entries = entity?.vcardArray?.[1];
  if (!Array.isArray(entries)) return null;
  const row = entries.find((item) => item[0] === field);
  const val = row?.[3];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

function findEntityByRole(entities: RdapEntity[] | undefined, role: string): RdapEntity | undefined {
  if (!entities) return undefined;
  for (const entity of entities) {
    if (entity.roles?.includes(role)) return entity;
    const nested = findEntityByRole(entity.entities, role);
    if (nested) return nested;
  }
  return undefined;
}

function readRdapResponse(response: IncomingMessage, resolve: (value: RdapRaw) => void, reject: (error: Error) => void) {
  const status = response.statusCode || 0;
  if (status !== 200) {
    response.destroy();
    const code = status === 404 ? 404 : status === 429 ? 503 : 502;
    reject(new ApiFailure(code, status === 404 ? 'Запис не знайдено.' : status === 429 ? 'Реєстр тимчасово обмежив частоту запитів.' : 'RDAP-сервер не повернув запис.'));
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  response.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > 524_288) response.destroy(new Error('RDAP response limit'));
    else chunks.push(chunk);
  });
  response.on('error', reject);
  response.on('end', () => {
    try { resolve(JSON.parse(Buffer.concat(chunks).toString()) as RdapRaw); }
    catch { reject(new ApiFailure(502, 'Некоректна RDAP-відповідь.')); }
  });
}

async function requestRdap(url: URL, redirectsLeft = 2): Promise<RdapRaw> {
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new ApiFailure(502, 'Адреса RDAP-сервера не відповідає політиці мережі.');
  }
  const resolver = new Resolver({ timeout: 1800, tries: 1 });
  const host = url.hostname;
  const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  const addresses = [v4, v6].flatMap((result) => result.status === 'fulfilled' ? result.value : []);
  const address = addresses[0];
  if (!address || addresses.some((value) => !publicIp(value))) {
    throw new ApiFailure(502, 'RDAP-сервер не має дозволеної публічної адреси.');
  }
  return new Promise((resolve, reject) => {
    const request = https.get({
      host: address,
      servername: host,
      port: 443,
      path: `${url.pathname}${url.search}`,
      headers: { Host: host, Accept: 'application/rdap+json, application/json', 'User-Agent': 'NetScope/1.0' },
      signal: AbortSignal.timeout(4200),
      agent: false,
    }, (response) => {
      const code = response.statusCode || 0;
      const loc = response.headers.location;
      if ([301, 302, 303, 307, 308].includes(code) && loc && redirectsLeft > 0) {
        response.destroy();
        try {
          const next = new URL(loc, url);
          void requestRdap(next, redirectsLeft - 1).then(resolve, reject);
        } catch {
          reject(new ApiFailure(502, 'Некоректне перенаправлення RDAP.'));
        }
        return;
      }
      readRdapResponse(response, resolve, reject);
    });
    request.on('error', reject);
  });
}

function queryWhoisPort43(server: string, query: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const resolver = new Resolver({ timeout: 1600, tries: 1 });
    resolver.resolve4(server).then((ips) => {
      const ip = ips[0];
      if (!ip || !publicIp(ip)) return reject(new ApiFailure(502, 'WHOIS-сервер недоступний.'));
      const socket = createConnection({ host: ip, port: 43, signal: AbortSignal.timeout(4500) });
      socket.setTimeout(3800);
      const chunks: Buffer[] = [];
      let total = 0;
      socket.on('connect', () => { socket.write(`${query}\r\n`); });
      socket.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > 128_000) {
          socket.destroy(new ApiFailure(502, 'WHOIS-відповідь перевищує ліміт.'));
          return;
        }
        chunks.push(chunk);
      });
      socket.on('timeout', () => { socket.destroy(); reject(new ApiFailure(504, 'WHOIS-сервер не відповів вчасно.')); });
      socket.on('error', (error) => reject(error instanceof ApiFailure ? error : new ApiFailure(502, 'Помилка з’єднання з WHOIS-сервером.')));
      socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    }).catch(() => reject(new ApiFailure(502, 'Не вдалося знайти WHOIS-сервер.')));
  });
}

async function classicWhoisDomain(domain: string): Promise<WhoisResult> {
  const iana = await queryWhoisPort43('whois.iana.org', domain);
  const refer = /^refer:\s*([a-z0-9.-]+)/im.exec(iana)?.[1];
  const raw = refer ? await queryWhoisPort43(refer, domain) : iana;
  const source = refer || 'whois.iana.org';

  const grab = (pattern: RegExp) => pattern.exec(raw)?.[1]?.trim() || null;
  const registrar = grab(/^(?:Registrar|registrar|organization):\s*(.+)$/im);
  const created = grab(/^(?:Creation Date|created):\s*(.+)$/im);
  const updated = grab(/^(?:Updated Date|modified|changed):\s*(.+)$/im);
  const expires = grab(/^(?:Registry Expiry Date|Expiration Date|expires):\s*(.+)$/im);
  const nameservers = [...new Set([...raw.matchAll(/^(?:Name Server|nserver):\s*([^\s]+)/gim)].map((m) => m[1].toLowerCase().replace(/\.$/, '')))].slice(0, 16);
  const statuses = [...new Set([...raw.matchAll(/^(?:Domain Status|status):\s*([^\r\n]+)/gim)].map((m) => m[1].trim()))].slice(0, 16);

  const events: { action: string; date: string }[] = [];
  if (created) events.push({ action: 'registration', date: created });
  if (updated) events.push({ action: 'last changed', date: updated });
  if (expires) events.push({ action: 'expiration', date: expires });

  const expiresDate = expires ? new Date(expires) : null;
  const daysUntilExpiry = expiresDate && !Number.isNaN(expiresDate.valueOf())
    ? Math.ceil((expiresDate.valueOf() - Date.now()) / 86_400_000)
    : null;

  return {
    query: domain,
    kind: 'domain',
    source,
    observedAt: observed(),
    registrar,
    created,
    updated,
    expires,
    daysUntilExpiry,
    dnssec: grab(/^DNSSEC:\s*(.+)$/im),
    statuses,
    nameservers,
    events,
    raw: raw.slice(0, 12_000),
  };
}

export async function whoisLookup(value: unknown): Promise<WhoisResult> {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiFailure(400, 'Введіть домен, IP-адресу або номер ASN (наприклад, AS13335).');
  }
  const rawInput = value.trim();

  // 1. ASN lookup
  const asnMatch = /^AS(\d{1,10})$/i.exec(rawInput);
  if (asnMatch) {
    const asnNum = asnMatch[1];
    const cacheKey = `whois:asn:${asnNum}`;
    const hit = await cached<WhoisResult>(cacheKey);
    if (hit) return hit;

    const url = new URL(`https://rdap.arin.net/registry/autnum/${asnNum}`);
    const data = await requestRdap(new URL(`https://rdap.db.ripe.net/autnum/${asnNum}`)).catch(() => requestRdap(url));
    const abuse = findEntityByRole(data.entities, 'abuse');
    const org = findEntityByRole(data.entities, 'registrant') || findEntityByRole(data.entities, 'administrative') || data.entities?.[0];
    const result: WhoisResult = {
      query: `AS${asnNum}`,
      kind: 'asn',
      source: 'RDAP Autnum',
      observedAt: observed(),
      statuses: (data.status || []).slice(0, 16),
      nameservers: [],
      events: (data.events || []).flatMap(({ eventAction, eventDate }) => eventAction && eventDate ? [{ action: eventAction, date: eventDate }] : []).slice(0, 16),
      network: {
        cidr: null,
        range: null,
        name: data.name || null,
        handle: data.handle || `AS${asnNum}`,
        country: data.country || null,
        organization: vcardField(org, 'fn'),
        abuseEmail: vcardField(abuse, 'email'),
        rir: data.handle?.includes('RIPE') ? 'RIPE NCC' : data.handle?.includes('ARIN') ? 'ARIN' : null,
      },
    };
    await saveCache(cacheKey, result, 1800);
    return result;
  }

  // 2. IP lookup via RDAP
  const ip = canonicalIp(rawInput);
  if (ip) {
    if (!publicIp(ip)) throw new ApiFailure(400, 'WHOIS доступний лише для публічних IP-адрес.');
    const cacheKey = `whois:ip:${ip}`;
    const hit = await cached<WhoisResult>(cacheKey);
    if (hit) return hit;

    const data = await requestRdap(new URL(`https://rdap.org/ip/${encodeURIComponent(ip)}`), 3);
    const cidrObj = data.cidr0_cidrs?.[0];
    const cidr = cidrObj ? `${cidrObj.v4prefix || cidrObj.v6prefix}/${cidrObj.length}` : null;
    const abuse = findEntityByRole(data.entities, 'abuse');
    const org = findEntityByRole(data.entities, 'registrant') || findEntityByRole(data.entities, 'administrative') || data.entities?.[0];
    const range = data.startAddress && data.endAddress ? `${data.startAddress} – ${data.endAddress}` : null;

    const result: WhoisResult = {
      query: ip,
      kind: 'ip',
      source: 'RDAP (RIR)',
      observedAt: observed(),
      statuses: (data.status || []).slice(0, 16),
      nameservers: [],
      events: (data.events || []).flatMap(({ eventAction, eventDate }) => eventAction && eventDate ? [{ action: eventAction, date: eventDate }] : []).slice(0, 16),
      network: {
        cidr,
        range,
        name: data.name || null,
        handle: data.handle || null,
        country: data.country || null,
        organization: vcardField(org, 'fn'),
        abuseEmail: vcardField(abuse, 'email'),
        rir: data.handle?.includes('RIPE') ? 'RIPE NCC' : data.handle?.includes('ARIN') ? 'ARIN' : data.handle?.includes('APNIC') ? 'APNIC' : null,
      },
    };
    await saveCache(cacheKey, result, 1800);
    return result;
  }

  // 3. Domain lookup (RDAP with TCP port 43 WHOIS fallback for .ua etc.)
  const domain = domainName(rawInput);
  const key = `whois:domain:${domain}`;
  const existing = await cached<WhoisResult>(key);
  if (existing) return existing;

  let bootstrap = await cached<Bootstrap>('rdap:bootstrap');
  if (!bootstrap) {
    try {
      bootstrap = await upstream<Bootstrap>('https://data.iana.org/rdap/dns.json');
      await saveCache('rdap:bootstrap', bootstrap, 86400);
    } catch { bootstrap = null; }
  }

  const zone = domain.split('.').at(-1)!;
  const base = bootstrap?.services.find(([zones]) => zones.includes(zone))?.[1].find((url) => url.startsWith('https://'));

  if (!base) {
    const fallback = await classicWhoisDomain(domain);
    await saveCache(key, fallback, 900);
    return fallback;
  }

  try {
    const url = new URL(`domain/${domain}`, base.endsWith('/') ? base : `${base}/`);
    const data = await requestRdap(url);
    const events = (data.events || []).flatMap(({ eventAction, eventDate }) => eventAction && eventDate ? [{ action: eventAction, date: eventDate }] : []).slice(0, 24);
    const findDate = (action: string) => events.find((e) => e.action.toLowerCase().includes(action))?.date ?? null;
    const created = findDate('registration');
    const updated = findDate('last changed');
    const expires = findDate('expiration');
    const expiresDate = expires ? new Date(expires) : null;
    const daysUntilExpiry = expiresDate && !Number.isNaN(expiresDate.valueOf())
      ? Math.ceil((expiresDate.valueOf() - Date.now()) / 86_400_000)
      : null;

    const registrarEntity = findEntityByRole(data.entities, 'registrar');
    const result: WhoisResult = {
      query: data.ldhName || domain,
      kind: 'domain',
      source: url.hostname,
      observedAt: observed(),
      registrar: vcardField(registrarEntity, 'fn'),
      created,
      updated,
      expires,
      daysUntilExpiry,
      dnssec: data.secureDNS?.delegationSigned === true ? 'Підписано (DNSSEC)' : data.secureDNS?.delegationSigned === false ? 'Не підписано' : null,
      statuses: (data.status || []).slice(0, 32),
      nameservers: (data.nameservers || []).flatMap(({ ldhName }) => ldhName ? [ldhName] : []).slice(0, 32),
      events,
    };
    await saveCache(key, result, 900);
    return result;
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 404) throw error;
    const fallback = await classicWhoisDomain(domain);
    await saveCache(key, fallback, 900);
    return fallback;
  }
}

export const rdapLookup = whoisLookup;
