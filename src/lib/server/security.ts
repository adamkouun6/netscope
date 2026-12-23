import { Resolver } from 'node:dns/promises';
import { torExit } from '../../../services/intel/data.mjs';
import type { DnsblItem, DnsblResult, MacLookupResult, PrivacyFlags } from '@/lib/contracts';
import { ApiFailure, cached, canonicalIp, observed, publicIp, saveCache, upstreamText } from './base';

const DNSBL_LISTS = [
  'zen.spamhaus.org',
  'bl.spamcop.net',
  'b.barracudacentral.org',
  'dnsbl.sorbs.net',
  'cbl.abuseat.org',
  'psbl.surriel.com',
  'dnsbl-1.uceprotect.net',
  'all.s5h.net',
  'bl.mailspike.net',
  'noptr.spamrats.com',
  'dyna.spamrats.com',
  'ubl.unsubscore.com',
  'ix.dnsbl.manitu.net',
  'dnsbl.dronebl.org',
] as const;

const HOSTING_PATTERNS = /\b(amazon|aws|google cloud|google llc|microsoft|azure|digitalocean|hetzner|ovh|linode|akamai|vultr|choopa|contabo|scaleway|oracle cloud|cloudflare|fastly|leaseweb|m247|datacamp|packet|equinix|softlayer|upcloud|hostinger|ionos|kamatera|gcore|frantech|buyvm|rackspace|alibaba|tencent|server|hosting|datacenter|data center|vps|cloud)\b/i;
const VPN_PATTERNS = /\b(mullvad|nordvpn|expressvpn|proton|surfshark|cyberghost|private internet access|pia|windscribe|ivpn|airvpn|torguard|hide\.me|ipvanish|purevpn|vyprvpn|zenmate|hotspot shield|adguard vpn|cloudflare warp|vpn)\b/i;
const PROXY_PATTERNS = /\b(proxy|luminati|bright data|oxylabs|smartproxy|geosurf|packetstream|iproyal|soax|netnut)\b/i;

let torSetCache: { ips: Set<string>; expiresAt: number } | null = null;

export async function isTorExitNode(ip: string): Promise<boolean> {
  if (!publicIp(ip)) return false;
  // Prefer the hourly local copy kept by intel-sync; fall back to a cached live fetch.
  const local = torExit(ip);
  if (local !== null) return local;
  if (torSetCache && torSetCache.expiresAt > Date.now()) {
    return torSetCache.ips.has(ip);
  }
  try {
    const cachedList = await cached<string[]>('tor:exit-nodes');
    if (cachedList) {
      torSetCache = { ips: new Set(cachedList), expiresAt: Date.now() + 1800_000 };
      return torSetCache.ips.has(ip);
    }
    const text = await upstreamText('https://check.torproject.org/torbulkexitlist', {}, 3500, 512_000);
    const ips = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
    torSetCache = { ips: new Set(ips), expiresAt: Date.now() + 3600_000 };
    await saveCache('tor:exit-nodes', ips, 14400);
    return torSetCache.ips.has(ip);
  } catch {
    return false;
  }
}

/**
 * bgp.tools tags describe a whole network. Large CDN networks (Google, Cloudflare) also run
 * a VPN product, so their "vpn" tag says nothing about a particular address.
 */
export function vpnNetwork(tags: readonly string[]) {
  return tags.includes('vpn') && !tags.includes('cdn');
}

export function evaluatePrivacy(input: {
  isTor: boolean;
  mmdbVpn?: boolean;
  mmdbProxy?: boolean;
  mmdbHosting?: boolean;
  organization?: string | null;
  isp?: string | null;
  ptr?: string | null;
  ip?: string | null;
}): PrivacyFlags {
  const combined = `${input.organization || ''} ${input.isp || ''} ${input.ptr || ''}`;
  const isTor = input.isTor;
  const isVpn = Boolean(input.mmdbVpn || VPN_PATTERNS.test(combined));
  const isProxy = Boolean(input.mmdbProxy || PROXY_PATTERNS.test(combined));
  const isHosting = Boolean(input.mmdbHosting || HOSTING_PATTERNS.test(combined));
  const reasons: string[] = [];

  if (isTor) reasons.push('IP знайдено в офіційному списку вихідних вузлів Tor');
  if (isVpn) reasons.push('Провайдер або PTR відповідає відомому VPN-сервісу');
  if (isProxy) reasons.push('Виявлено ознаки проксі-мережі');
  if (isHosting) reasons.push('IP належить дата-центру або хмарному хостингу');

  const riskLevel: PrivacyFlags['riskLevel'] =
    isTor || isProxy || isVpn ? 'high' : isHosting ? 'medium' : 'low';

  return { isTor, isVpn, isProxy, isHosting, reasons, riskLevel };
}

export async function checkDnsbl(ipValue: unknown): Promise<DnsblResult> {
  const ip = typeof ipValue === 'string' ? canonicalIp(ipValue.trim()) : null;
  if (!ip || !publicIp(ip)) {
    throw new ApiFailure(400, 'Введіть коректну публічну IPv4-адресу для перевірки у спам-базах.');
  }
  if (ip.includes(':')) {
    throw new ApiFailure(400, 'Класичні DNSBL спам-бази підтримують лише IPv4-адреси.');
  }

  const cacheKey = `dnsbl:v2:${ip}`;
  const hit = await cached<DnsblResult>(cacheKey);
  if (hit) return hit;

  const reversed = ip.split('.').reverse().join('.');
  const items: DnsblItem[] = await Promise.all(
    DNSBL_LISTS.map(async (list) => {
      const start = performance.now();
      const resolver = new Resolver({ timeout: 1400, tries: 1 });
      try {
        const addresses = await resolver.resolve4(`${reversed}.${list}`);
        const code = addresses[0] || null;
        // Spamhaus returns 127.255.255.x for query limit / policy blocks, not actual listing
        const available = !!code && code.startsWith('127.') && !code.startsWith('127.255.255.');
        return {
          list,
          listed: available,
          available,
          code,
          ms: Math.round(performance.now() - start),
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        return { list, listed: false, available: code === 'ENOTFOUND' || code === 'ENODATA', code: null, ms: Math.round(performance.now() - start) };
      }
    }),
  );

  items.sort((a, b) => Number(b.listed) - Number(a.listed) || a.list.localeCompare(b.list));
  const result: DnsblResult = {
    ip,
    checked: items.filter((item) => item.available).length,
    unavailable: items.filter((item) => !item.available).length,
    listedCount: items.filter((item) => item.listed).length,
    observedAt: observed(),
    items,
  };
  if (result.checked) await saveCache(cacheKey, result, result.unavailable ? 60 : 600);
  return result;
}

export async function lookupMacVendor(value: unknown): Promise<MacLookupResult> {
  if (typeof value !== 'string') throw new ApiFailure(400, 'Введіть MAC-адресу.');
  const cleaned = value.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  if (cleaned.length < 6 || cleaned.length > 12) {
    throw new ApiFailure(400, 'Введіть коректну MAC-адресу (наприклад, 00:1A:2B:3C:4D:5E або перші 6 символів OUI).');
  }
  const prefix = `${cleaned.slice(0, 2)}:${cleaned.slice(2, 4)}:${cleaned.slice(4, 6)}`;
  const formatted = cleaned.match(/.{1,2}/g)?.join(':') || prefix;
  const cacheKey = `mac:${prefix}`;
  const hit = await cached<MacLookupResult>(cacheKey);
  if (hit) return hit;

  try {
    const vendor = (await upstreamText(`https://api.macvendors.com/${encodeURIComponent(prefix)}`, {}, 3000, 1024)).trim();
    const result: MacLookupResult = { mac: formatted, prefix, vendor: vendor || null, source: 'MACVendors OUI' };
    await saveCache(cacheKey, result, 86400 * 7);
    return result;
  } catch {
    return { mac: formatted, prefix, vendor: null, source: 'MACVendors OUI' };
  }
}
