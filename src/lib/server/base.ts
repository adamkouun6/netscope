import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { domainToASCII } from 'node:url';
import ipaddr from 'ipaddr.js';
import { createClient } from 'redis';

export class ApiFailure extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function canonicalIp(value: string | null): string | null {
  if (!value || value.includes('%') || !ipaddr.isValid(value)) return null;
  return ipaddr.process(value).toString();
}

export function publicIp(value: string | null): boolean {
  const normalized = canonicalIp(value);
  return !!normalized && ipaddr.parse(normalized).range() === 'unicast';
}

export function domainName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiFailure(400, 'Введіть доменне ім’я, наприклад example.org.');
  }
  let cleaned = value.trim();
  if (/^https?:\/\//i.test(cleaned)) {
    try { cleaned = new URL(cleaned).hostname; } catch {
      throw new ApiFailure(400, 'Введіть коректне доменне ім’я або URL.');
    }
  }
  if (cleaned.length > 300 || /[\s:/@\\?#%]/u.test(cleaned)) {
    throw new ApiFailure(400, 'Введіть доменне ім’я, наприклад example.org.');
  }
  const ascii = domainToASCII(cleaned.replace(/\.$/, '')).toLowerCase();
  const labels = ascii.split('.');
  if (ascii.length > 253 || labels.length < 2 || canonicalIp(ascii) || labels.some((label) =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new ApiFailure(400, 'Введіть коректне публічне доменне ім’я.');
  }
  return ascii;
}

export type ResolvedTarget = {
  input: string;
  host: string;
  ip: string;
  family: 4 | 6;
  isDomain: boolean;
  allIps: string[];
};

export async function resolvePublicHost(value: unknown): Promise<ResolvedTarget> {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiFailure(400, 'Введіть публічну IP-адресу або домен.');
  }
  const raw = value.trim();
  const directIp = canonicalIp(raw);
  if (directIp) {
    if (!publicIp(directIp)) {
      throw new ApiFailure(400, 'Перевірка приватних, локальних та службових IP-адрес заборонена.');
    }
    const family: 4 | 6 = directIp.includes(':') ? 6 : 4;
    return { input: raw, host: directIp, ip: directIp, family, isDomain: false, allIps: [directIp] };
  }
  const host = domainName(raw);
  const resolver = new Resolver({ timeout: 2200, tries: 1 });
  const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  const ips = [v4, v6]
    .flatMap((result) => result.status === 'fulfilled' ? result.value : [])
    .map((addr) => canonicalIp(addr))
    .filter((addr): addr is string => !!addr);
  if (!ips.length) {
    throw new ApiFailure(404, `Не вдалося визначити IP-адресу для домену ${host}.`);
  }
  if (ips.some((addr) => !publicIp(addr))) {
    throw new ApiFailure(400, 'Домен вказує на приватну або службову мережу — перевірка заблокована.');
  }
  const primary = ips.find((addr) => !addr.includes(':')) || ips[0];
  return { input: raw, host, ip: primary, family: primary.includes(':') ? 6 : 4, isDomain: true, allIps: [...new Set(ips)] };
}

export const nodeName = () => process.env.DIAGNOSTIC_NODE || 'Локальний вузол';
export const observed = () => new Date().toISOString();
export const clientIp = (request: Request) => canonicalIp(request.headers.get('x-netdiag-client-ip'));

const safeHeaderNames = [
  'user-agent', 'accept', 'accept-language', 'accept-encoding',
  'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'sec-ch-ua-arch',
  'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site',
  'dnt', 'sec-gpc', 'upgrade-insecure-requests', 'cache-control', 'connection',
];

export function extractRequestHeaders(request: Request): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of safeHeaderNames) {
    const value = request.headers.get(name);
    if (value) result[name] = value.slice(0, 512);
  }
  return result;
}

export function json(data: unknown, status = 200, extra?: HeadersInit) {
  const headers = new Headers(extra);
  if(!headers.has('Cache-Control'))headers.set('Cache-Control', 'no-store');
  return Response.json(data, { status, headers });
}

export async function readBounded(stream: ReadableStream<Uint8Array> | null, max: number) {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new ApiFailure(413, 'Перевищено допустимий розмір запиту.');
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function bodyObject(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(await readBounded(request.body, 8192)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    throw new ApiFailure(400, 'Некоректний JSON.');
  }
}

export async function upstream<T>(url: string | URL, init: RequestInit = {}, timeout = 4500, max = 768 * 1024): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 404) throw new ApiFailure(404, 'Запис відсутній у джерелі.');
    if (response.status === 429) throw new ApiFailure(503, 'Джерело тимчасово обмежило частоту запитів.');
    throw new ApiFailure(502, 'Зовнішнє джерело не відповіло успішно.');
  }
  return JSON.parse(new TextDecoder().decode(await readBounded(response.body, max))) as T;
}

export async function upstreamText(url: string | URL, init: RequestInit = {}, timeout = 4500, max = 1024 * 1024): Promise<string> {
  const response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new ApiFailure(502, 'Зовнішнє джерело не відповіло успішно.');
  }
  return new TextDecoder().decode(await readBounded(response.body, max));
}

let redis: ReturnType<typeof createClient> | undefined;
let redisReady: Promise<unknown> | undefined;
let cacheClient:ReturnType<typeof createClient>|undefined;
async function cacheStore(){
  const url=process.env.CACHE_REDIS_URL;
  if(!url)return null;
  if(!cacheClient){
    const client=createClient({url,disableOfflineQueue:true,socket:{connectTimeout:1200}});
    cacheClient=client;
    client.on('error',()=>{});
    void client.connect().catch(()=>{cacheClient=undefined});
  }
  return cacheClient;
}
export async function shared() {
  if (!process.env.REDIS_URL) return null;
  if (!redis) {
    redis = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true, socket: { connectTimeout: 1500 } });
    redis.on('error', () => {});
    redisReady = redis.connect().catch(() => { redis = undefined; });
  }
  const connection = redis;
  if (!connection.isReady && redisReady) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([redisReady, new Promise((resolve) => { timer = setTimeout(resolve, 1550); })]);
    } finally { clearTimeout(timer); }
  }
  return connection;
}

const local = new Map<string, { value: string; expires: number }>();
function readLocal(key: string) {
  const item = local.get(key);
  if (!item) return null;
  if (item.expires > Date.now()) return item.value;
  local.delete(key);
  return null;
}

function pruneLocal() {
  const now = Date.now();
  for (const [key, item] of local) if (item.expires <= now) local.delete(key);
}

export async function cached<T>(key: string): Promise<T | null> {
  try {
    const connection = await cacheStore();
    const value = connection?.isReady ? await connection.get(`netdiag:cache:${key}`) : readLocal(`cache:${key}`);
    return value ? JSON.parse(value) as T : null;
  } catch { return null; }
}

export async function forgetCache(key:string){
  local.delete('cache:'+key);
  try{
    const connection=await cacheStore();
    if(connection?.isReady)await connection.del('netdiag:cache:'+key);
  }catch{ /* Short TTL still bounds stale responses when cache is unavailable. */ }
}
export async function saveCache(key: string, value: unknown, seconds: number) {
  if (seconds < 1) return;
  const payload = JSON.stringify(value);
  if (payload.length > 500_000) return;
  try {
    const connection = await cacheStore();
    if (connection?.isReady) await connection.set(`netdiag:cache:${key}`, payload, { EX: seconds });
    else {
      if (local.size >= 1600) pruneLocal();
      if (local.size < 1600) local.set(`cache:${key}`, { value: payload, expires: Date.now() + seconds * 1000 });
    }
  } catch { /* A failed cache write does not discard the measurement. */ }
}

const countWithExpiry = 'local n=redis.call("INCR",KEYS[1]); if n==1 then redis.call("EXPIRE",KEYS[1],ARGV[1]); end; return n';

export async function limit(key: string, max: number, seconds: number, sessionExpiry?: number) {
  const bucket = Math.floor(Date.now() / (seconds * 1000));
  const redisKey = `netdiag:limit:${key}:${sessionExpiry ?? bucket}`;
  let count: number;
  const connection = await shared();
  if (connection) {
    try {
      count = Number(await connection.eval(countWithExpiry, { keys: [redisKey], arguments: [String(seconds)] }));
    } catch { throw new ApiFailure(503, 'Обмежувач запитів тимчасово недоступний.'); }
  } else {
    if (local.size >= 2400) pruneLocal();
    if (local.size >= 2400 && !local.has(redisKey)) throw new ApiFailure(503, 'Вузол тимчасово перевантажений.');
    count = Number(readLocal(redisKey) || 0) + 1;
    local.set(redisKey, { value: String(count), expires: sessionExpiry ?? (bucket + 1) * seconds * 1000 });
  }
  if (count > max) throw new ApiFailure(429, 'Ліміт запитів вичерпано. Спробуйте трохи пізніше.');
}

export function rateKey(request: Request) {
  const address = clientIp(request) || 'unknown';
  const prefix = address.includes(':') ? ipaddr.parse(address).toByteArray().slice(0, 8).join('.') : address;
  return createHash('sha256').update(prefix).digest('hex').slice(0, 24);
}

export async function limited(request: Request, tool: string, perClient = 20, perNode = 240, seconds = 60) {
  await limit(`${tool}:${rateKey(request)}`, perClient, seconds);
  await limit(`${tool}:node`, perNode, seconds);
}

export async function once(key: string, seconds: number) {
  const fullKey = `netdiag:once:${key}`;
  const connection = await shared();
  if (connection) {
    try { return (await connection.set(fullKey, '1', { EX: seconds, NX: true })) === 'OK'; }
    catch { throw new ApiFailure(503, 'Обмежувач запитів тимчасово недоступний.'); }
  }
  if (readLocal(fullKey)) return false;
  if (local.size >= 2400) pruneLocal();
  if (local.size >= 2400) throw new ApiFailure(503, 'Вузол тимчасово перевантажений.');
  local.set(fullKey, { value: '1', expires: Date.now() + seconds * 1000 });
  return true;
}
