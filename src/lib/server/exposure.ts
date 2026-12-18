import { ApiFailure, cached, observed, publicIp, saveCache, upstream } from './base';

export type Exposure = {
  ip: string;
  found: boolean;
  ports: number[];
  hostnames: string[];
  tags: string[];
  vulns: string[];
  cpes: string[];
  observedAt: string;
  source: 'Shodan InternetDB';
};

type Raw = { ports?: unknown; hostnames?: unknown; tags?: unknown; vulns?: unknown; cpes?: unknown };

const list = (value: unknown, ok: (s: string) => boolean, max: number) =>
  Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && ok(v)))].slice(0, max) : [];

/** Keep only well-formed values: the response is shown on our page. */
export function sanitizeExposure(ip: string, raw: Raw | null): Exposure {
  const ports = Array.isArray(raw?.ports)
    ? [...new Set(raw.ports.filter((p): p is number => Number.isInteger(p) && p >= 1 && p <= 65535))].sort((a, b) => a - b).slice(0, 100)
    : [];
  return {
    ip,
    found: Boolean(raw),
    ports,
    hostnames: list(raw?.hostnames, (s) => s.length <= 253 && /^[a-z0-9.-]+$/i.test(s), 20),
    tags: list(raw?.tags, (s) => /^[a-z0-9-]{1,40}$/.test(s), 20),
    vulns: list(raw?.vulns, (s) => /^CVE-\d{4}-\d{4,7}$/.test(s), 100).sort(),
    cpes: list(raw?.cpes, (s) => s.length <= 200 && /^cpe:\/[aho]:[\w.:~%+-]*$/i.test(s), 50),
    observedAt: observed(),
    source: 'Shodan InternetDB',
  };
}

/** Passive data about the visitor's own public IP. Never called for other targets. */
export async function exposure(ip: string | null): Promise<Exposure> {
  if (process.env.INTERNETDB === '0') throw new ApiFailure(404, 'Перевірку вимкнено на цьому сервері.');
  if (!ip || !publicIp(ip)) throw new ApiFailure(422, 'Перевірка доступна лише для публічної IP-адреси.');
  const key = `internetdb:${ip}`;
  const hit = await cached<Exposure>(key);
  if (hit) return hit;
  let raw: Raw | null;
  try {
    raw = await upstream<Raw>(`https://internetdb.shodan.io/${encodeURIComponent(ip)}`, { headers: { Accept: 'application/json' } }, 4000, 256 * 1024);
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 404) raw = null;
    else throw new ApiFailure(503, 'Shodan InternetDB тимчасово недоступний. Спробуйте пізніше.');
  }
  const result = sanitizeExposure(ip, raw);
  await saveCache(key, result, 86_400);
  return result;
}
