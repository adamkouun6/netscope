import { execFile } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { createConnection } from 'node:net';
import tls from 'node:tls';
import { promisify } from 'node:util';
import {
  median,
  type Hop,
  type NetworkResult,
  type PortCheckItem,
  type RedirectStep,
  type SiteInspectResult,
} from '@/lib/contracts';
import { ApiFailure, canonicalIp, limit, nodeName, observed, publicIp, resolvePublicHost } from './base';
import { asnFor, lookupIpProfile } from './identity';

const exec = promisify(execFile);
const windows = process.platform === 'win32';

export const COMMON_PORTS: { port: number; service: string }[] = [
  { port: 21, service: 'FTP' },
  { port: 22, service: 'SSH' },
  { port: 23, service: 'Telnet' },
  { port: 53, service: 'DNS' },
  { port: 80, service: 'HTTP' },
  { port: 110, service: 'POP3' },
  { port: 143, service: 'IMAP' },
  { port: 443, service: 'HTTPS' },
  { port: 445, service: 'SMB' },
  { port: 3306, service: 'MySQL' },
  { port: 3389, service: 'RDP' },
  { port: 5432, service: 'PostgreSQL' },
  { port: 6379, service: 'Redis' },
  { port: 8080, service: 'HTTP-Alt' },
  { port: 8443, service: 'HTTPS-Alt' },
  { port: 25565, service: 'Minecraft' },
];

const portServiceMap = new Map(COMMON_PORTS.map((item) => [item.port, item.service]));

export function pingSamples(output: string): number[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const value = /(?:time|час|время)\s*([=<])\s*(\d+(?:[.,]\d+)?)\s*(?:ms|мс)(?=\s|$)/iu.exec(line) ||
      (/\bTTL\s*=/i.test(line) ? /([=<])\s*(\d+(?:[.,]\d+)?)\s*(?:ms|мс)(?=\s|$)/iu.exec(line) : null);
    if (!value) return [];
    const numeric = Number(value[2].replace(',', '.'));
    return [value[1] === '<' ? numeric / 2 : numeric];
  });
}

export function traceHops(output: string): Omit<Hop, 'asn' | 'ptr' | 'org' | 'countryCode'>[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const row = /^\s*(\d{1,2})\s+(.+)$/.exec(line);
    if (!row) return [];
    const parts = [...row[2].matchAll(/(<\s*)?(\d+(?:[.,]\d+)?)\s*(?:ms|мс)(?=\s|$)/giu)];
    const address = row[2].split(/\s+/).map((token) => canonicalIp(token.replace(/[()]/g, ''))).find(Boolean) || null;
    const ms = median(parts.map((part) => Number(part[2].replace(',', '.')) / (part[1] ? 2 : 1)));
    return [{ number: Number(row[1]), address, ms }];
  });
}

export function decodeUtilityOutput(output: Buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(output); }
  catch { return new TextDecoder(windows ? 'ibm866' : 'utf-8').decode(output); }
}

async function utility(program: string, args: string[], timeout: number) {
  try {
    const { stdout } = await exec(program, args, {
      encoding: 'buffer',
      timeout,
      windowsHide: true,
      maxBuffer: 96_000,
      env: { ...process.env, LC_ALL: 'C' },
    });
    return decodeUtilityOutput(stdout);
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stdout?: Buffer; killed?: boolean };
    if (failure.stdout?.length && !failure.killed && typeof failure.code === 'number') return decodeUtilityOutput(failure.stdout);
    throw new ApiFailure(503, 'Системна мережева утиліта недоступна або перевищила час виконання.');
  }
}

export function tcpHealth(address: string, port: number, timeoutMs = 1700): Promise<PortCheckItem> {
  const service = portServiceMap.get(port) || `TCP/${port}`;
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = createConnection({ host: address, port });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      const ms = Math.round(performance.now() - start);
      socket.destroy();
      resolve({ port, service, status: 'open', ms });
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve({ port, service, status: 'timeout', ms: null });
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      const ms = Math.round(performance.now() - start);
      resolve({ port, service, status: error.code === 'ECONNREFUSED' ? 'closed' : 'unavailable', ms: error.code === 'ECONNREFUSED' ? ms : null });
    });
  });
}

function parsePortList(ports: unknown, maxCount: number): number[] {
  if (!Array.isArray(ports) || !ports.length) {
    return COMMON_PORTS.slice(0, maxCount).map((p) => p.port);
  }
  const unique = new Set<number>();
  for (const item of ports) {
    const num = typeof item === 'number' ? item : Number(item);
    if (!Number.isInteger(num) || num < 1 || num > 65535) {
      throw new ApiFailure(400, 'Номер порту має бути цілим числом від 1 до 65535.');
    }
    if (num === 25) {
      throw new ApiFailure(400, 'Перевірка порту 25 (SMTP) обмежена політикою безпеки.');
    }
    unique.add(num);
    if (unique.size >= maxCount) break;
  }
  return [...unique];
}

type ResolvedHost = Awaited<ReturnType<typeof resolvePublicHost>>;

function requireAuthorizedHost(host: string) {
  const allowed = (process.env.DIAGNOSTIC_HOSTS || '').split(',').map((entry) => entry.trim().toLowerCase().replace(/\.$/, ''));
  if (!allowed.includes(host.toLowerCase())) throw new ApiFailure(403, 'Активна перевірка доступна для погоджених вузлів.');
}

export async function runNetworkCheck(kind: string | null, targetInput: string | null, ports?: unknown, expectedIp?: string | null): Promise<NetworkResult> {
  const resolved = await resolvePublicHost(targetInput);
  if (expectedIp && resolved.ip !== expectedIp) throw new ApiFailure(409, 'DNS-адреса змінилася. Повторіть перевірку.');
  return checkResolved(kind, resolved, ports);
}

async function checkResolved(kind: string | null, resolved: ResolvedHost, ports?: unknown): Promise<NetworkResult> {
  if (kind !== 'ping' && kind !== 'trace' && kind !== 'ports') {
    throw new ApiFailure(400, 'Оберіть тип діагностики (ping, trace або ports).');
  }
  const portList = kind === 'ports' ? parsePortList(ports, 1) : null;
  requireAuthorizedHost(resolved.host);
  const common = { target: resolved.host, resolvedIp: resolved.ip, node: nodeName(), observedAt: observed() };
  const v6 = resolved.family === 6;

  if (kind === 'ping') {
    const args = windows ? [v6 ? '-6' : '-4', '-n', '4', '-w', '900'] : [v6 ? '-6' : '-4', '-n', '-c', '4', '-W', '1'];
    const samples = pingSamples(await utility(windows ? 'ping.exe' : 'ping', [...args, resolved.ip], 6500));
    const min = samples.length ? Math.min(...samples) : null;
    const max = samples.length ? Math.max(...samples) : null;
    const avg = samples.length ? samples.reduce((sum, v) => sum + v, 0) / samples.length : null;
    const diffs = samples.slice(1).map((v, i) => Math.abs(v - samples[i]));
    const jitter = diffs.length ? diffs.reduce((s, v) => s + v, 0) / diffs.length : null;
    return {
      ...common,
      kind,
      sent: 4,
      received: samples.length,
      lossPercent: Math.round(((4 - samples.length) / 4) * 100),
      min,
      avg,
      median: median(samples),
      max,
      jitter,
      samples,
    };
  }

  if (kind === 'trace') {
    const args = windows ? [v6 ? '-6' : '-4', '-d', '-h', '14', '-w', '450'] : [v6 ? '-6' : '-4', '-n', '-m', '14', '-q', '1', '-w', '0.5'];
    const rows = traceHops(await utility(windows ? 'tracert' : 'traceroute', [...args, resolved.ip], 22_000));
    const ptrResolver = new Resolver({ timeout: 650, tries: 1 });
    const hops: Hop[] = await Promise.all(rows.map(async (row) => {
      if (!row.address || !publicIp(row.address)) {
        return { ...row, ptr: null, asn: null, org: null, countryCode: null };
      }
      const [ptr, localAsn] = await Promise.all([
        ptrResolver.reverse(row.address).then((names) => names[0] || null).catch(() => null),
        asnFor(row.address),
      ]);
      return {
        ...row,
        ptr,
        asn: localAsn?.autonomous_system_number ?? null,
        org: localAsn?.autonomous_system_organization ?? null,
        countryCode: null,
      };
    }));
    return { ...common, kind, hops };
  }

  // kind === 'ports' (single port for arbitrary external host)
  const items = await Promise.all(portList!.map((port) => tcpHealth(resolved.ip, port)));
  return { ...common, kind: 'ports', items };
}

export async function scanSelfPorts(ip: string | null, ports?: unknown): Promise<NetworkResult> {
  if (!ip || !publicIp(ip)) {
    throw new ApiFailure(422, 'Сканер портів працює лише для публічної IP-адреси.');
  }
  const portList = parsePortList(ports, 16);
  requireAuthorizedHost(ip);
  await limit(`target:${ip}`, 20, 60);
  const items = await Promise.all(portList.map((port) => tcpHealth(ip, port, 1400)));
  return {
    target: ip,
    resolvedIp: ip,
    node: nodeName(),
    observedAt: observed(),
    kind: 'ports',
    items,
  };
}

export async function networkCheck(kindParam: string | null, targetInput: string | null, ports?: unknown): Promise<NetworkResult> {
  const resolved = await resolvePublicHost(targetInput);
  if (kindParam === 'ports') parsePortList(ports, 1);
  requireAuthorizedHost(resolved.host);
  await limit(`target:${resolved.ip}`, 20, 60);
  if (process.env.PROBE_SERVICE_URL && process.env.PROBE_SERVICE_TOKEN && kindParam !== 'ports') {
    const url = new URL('/check', process.env.PROBE_SERVICE_URL);
    url.search = new URLSearchParams({ target: resolved.host, kind: kindParam || '', expectedIp: resolved.ip }).toString();
    const response = await fetch(url, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(23_000),
      headers: { Authorization: `Bearer ${process.env.PROBE_SERVICE_TOKEN}` },
    });
    if (!response.ok) throw new ApiFailure(503, 'Діагностичний вузол не зміг виконати перевірку.');
    return response.json() as Promise<NetworkResult>;
  }
  return checkResolved(kindParam, resolved, ports);
}

// --- Site Inspector: HTTP Redirects + Deep SSL/TLS ---

const SECURITY_HEADERS = [
  'strict-transport-security',
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
];

function inspectTlsCert(ip: string, port: number, hostname: string): Promise<SiteInspectResult['tls']> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: ip, port, servername: hostname, rejectUnauthorized: false });
    socket.setTimeout(2600, () => { socket.destroy(); resolve(null); });
    socket.once('error', () => resolve(null));
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const cipher = socket.getCipher();
      const mismatch = tls.checkServerIdentity(hostname, cert);
      const issuer = cert.issuer?.O || cert.issuer?.CN || null;
      const subject = cert.subject?.CN || null;
      const validFrom = cert.valid_from ? new Date(cert.valid_from) : null;
      const validUntil = cert.valid_to ? new Date(cert.valid_to) : null;
      const validUntilIso = validUntil && !Number.isNaN(validUntil.valueOf()) ? validUntil.toISOString() : null;
      const daysRemaining = validUntil && !Number.isNaN(validUntil.valueOf())
        ? Math.ceil((validUntil.valueOf() - Date.now()) / 86_400_000)
        : null;
      const san = (cert.subjectaltname || '')
        .split(',')
        .map((part) => part.trim().replace(/^DNS:/i, ''))
        .filter(Boolean)
        .slice(0, 40);

      resolve({
        version: socket.getProtocol(),
        cipher: cipher ? `${cipher.name}${cipher.standardName ? ` (${cipher.standardName})` : ''}` : null,
        subject: Array.isArray(subject) ? subject.join(', ') : subject,
        issuer: Array.isArray(issuer) ? issuer.join(', ') : issuer,
        san,
        serialNumber: cert.serialNumber || null,
        fingerprint256: cert.fingerprint256 || null,
        validFrom: validFrom && !Number.isNaN(validFrom.valueOf()) ? validFrom.toISOString() : null,
        validUntil: validUntilIso,
        daysRemaining,
        authorized: socket.authorized && !mismatch,
        verificationError: mismatch?.message || (socket.authorizationError ? String(socket.authorizationError) : null),
      });
      socket.destroy();
    });
  });
}

function singleHttpStep(url: URL, ip: string): Promise<{ status: number; location: string | null; headers: Record<string, string>; ms: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const isHttps = url.protocol === 'https:';
    const port = url.port ? Number(url.port) : (isHttps ? 443 : 80);
    const transport = isHttps ? https : http;
    const req = transport.request({
      host: ip,
      port,
      servername: isHttps ? url.hostname : undefined,
      method: 'HEAD',
      path: `${url.pathname || '/'}${url.search}`,
      headers: {
        Host: url.port ? `${url.hostname}:${url.port}` : url.hostname,
        'User-Agent': 'NetScope-Inspector/1.0',
        Accept: '*/*',
      },
      rejectUnauthorized: false,
      signal: AbortSignal.timeout(3200),
      agent: false,
    }, (res) => {
      const headers: Record<string, string> = {};
      for (const [key, val] of Object.entries(res.headers)) {
        if (val !== undefined) headers[key] = (Array.isArray(val) ? val.join(', ') : val).slice(0, 1000);
      }
      res.resume();
      resolve({
        status: res.statusCode ?? 0,
        location: typeof res.headers.location === 'string' ? res.headers.location : null,
        headers,
        ms: Math.round(performance.now() - start),
      });
    });
    req.on('error', reject);
    req.end();
  });
}

export async function inspectSite(input: unknown): Promise<SiteInspectResult> {
  if (typeof input !== 'string' || !input.trim()) {
    throw new ApiFailure(400, 'Введіть домен або URL сайту.');
  }
  const raw = input.trim();
  const initialUrlStr = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let currentUrl: URL;
  try { currentUrl = new URL(initialUrlStr); }
  catch { throw new ApiFailure(400, 'Введіть коректну адресу сайту.'); }

  if (!['http:', 'https:'].includes(currentUrl.protocol) || currentUrl.username || currentUrl.password) {
    throw new ApiFailure(400, 'Підтримуються лише публічні HTTP та HTTPS адреси.');
  }

  const firstTarget = await resolvePublicHost(currentUrl.hostname);
  requireAuthorizedHost(firstTarget.host);
  if (currentUrl.port) throw new ApiFailure(400, 'Перевірка сайту працює зі стандартними портами HTTP та HTTPS.');
  await limit(`site:${firstTarget.ip}`, 20, 60);

  const startedAt = performance.now();
  const redirects: RedirectStep[] = [];
  let finalHeaders: Record<string, string> = {};
  let finalStatus: number | null = null;
  let finalTarget = firstTarget;

  for (let hop = 0; hop < 5; hop++) {
    const resolved = hop === 0 ? firstTarget : await resolvePublicHost(currentUrl.hostname);
    finalTarget = resolved;
    try {
      const step = await singleHttpStep(currentUrl, resolved.ip);
      finalHeaders = step.headers;
      finalStatus = step.status;
      if ([301, 302, 303, 307, 308].includes(step.status) && step.location) {
        redirects.push({ url: currentUrl.href, status: step.status, location: step.location, ms: step.ms });
        const nextUrl = new URL(step.location, currentUrl);
        if (!['http:', 'https:'].includes(nextUrl.protocol) || nextUrl.username || nextUrl.password || nextUrl.port || nextUrl.hostname !== currentUrl.hostname || hop === 4) break;
        currentUrl = nextUrl;
        continue;
      }
      break;
    } catch {
      if (hop === 0 && currentUrl.protocol === 'https:' && !/^https:\/\//i.test(raw)) {
        currentUrl = new URL(`http://${currentUrl.host}${currentUrl.pathname}${currentUrl.search}`);
        continue;
      }
      break;
    }
  }

  const tlsInfo = currentUrl.protocol === 'https:'
    ? await inspectTlsCert(finalTarget.ip, currentUrl.port ? Number(currentUrl.port) : 443, currentUrl.hostname)
    : await inspectTlsCert(firstTarget.ip, 443, firstTarget.host);

  const securityHeaders = Object.fromEntries(
    SECURITY_HEADERS.map((name) => [name, finalHeaders[name] ?? null]),
  );

  return {
    target: firstTarget.host,
    resolvedIp: finalTarget.ip,
    node: nodeName(),
    observedAt: observed(),
    finalUrl: currentUrl.href,
    httpStatus: finalStatus,
    totalMs: Math.round(performance.now() - startedAt),
    redirects,
    server: finalHeaders['server'] || null,
    contentType: finalHeaders['content-type'] || null,
    securityHeaders,
    allHeaders: finalHeaders,
    tls: tlsInfo,
  };
}

export async function lookupHostSummary(input: unknown) {
  const resolved = await resolvePublicHost(input);
  const profile = await lookupIpProfile(resolved.ip, 'direct');
  return { resolved, profile };
}
