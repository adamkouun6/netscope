import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import {stat} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import maxmind, { type AsnResponse, type CityResponse, type Reader, type Response as MmdbResponse } from 'maxmind';
import type { Identity, IpProfile } from '@/lib/contracts';
import { cached, canonicalIp, clientIp, extractRequestHeaders, nodeName, observed, publicIp, saveCache, upstream } from './base';
import { evaluatePrivacy, isTorExitNode, vpnNetwork } from './security';
import { asnInfo, asnTags, dropFor, ipinfoPath, torExit } from '../../../services/intel/data.mjs';
import type { IpIntel } from '@/lib/contracts';

type IpinfoLite = { asn?: string; as_name?: string; as_domain?: string; country_code?: string; country?: string };

type ProviderResponse = { isp?: string };
type NetworkResponse = {
  is_anonymous_vpn?: boolean;
  is_public_proxy?: boolean;
  is_tor_exit_node?: boolean;
  is_hosting_provider?: boolean;
  is_residential_proxy?: boolean;
};

type IpWhoisApi = {
  success?: boolean;
  ip?: string;
  country?: string;
  country_code?: string;
  region?: string;
  city?: string;
  postal?: string;
  latitude?: number;
  longitude?: number;
  calling_code?: string;
  timezone?: { id?: string; utc?: string };
  currency?: { code?: string; symbol?: string; name?: string };
  connection?: { asn?: number; org?: string; isp?: string; domain?: string };
};

const readers = new Map<string, { promise: Promise<Reader<MmdbResponse>>; refreshAt: number; version?:string }>();

async function database<T>(path: string | undefined, address: string): Promise<T | null> {
  if (!path) return null;
  let entry = readers.get(path);
  if (!entry || entry.refreshAt <= Date.now()) {
    const previous=entry;
    const next:NonNullable<typeof entry>={promise:Promise.resolve().then(async()=>{
      try{
        const info=await stat(path);
        const version=info.mtimeMs+'-'+info.size+'-'+info.ino;
        const reader=previous?.version===version?await previous.promise:await maxmind.open(path);
        next.version=version;
        return reader;
      }catch(error){
        next.refreshAt=Date.now()+30000;
        if(previous?.version){next.version=previous.version;return previous.promise}
        throw error;
      }
    }),refreshAt:Date.now()+300_000};
    entry=next;
    readers.set(path,entry);
  }
  try { return (await entry.promise).get(address) as T | null; }
  catch { return null; }
}

export function asnFor(address: string) {
  return database<AsnResponse>(localDb('ASN'), address);
}

function localDb(kind: 'CITY' | 'ASN') {
  const configured = process.env[`GEOIP_${kind}_DB`];
  const path = join(process.env.GEOIP_DATA_DIR || 'data', `dbip-${kind.toLowerCase()}-lite.mmdb`);
  return configured || (existsSync(path) ? path : undefined);
}

function optionalHttps(value: string | undefined) {
  try {
    const url = new URL(value || '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

async function detectExternalPublicIp(): Promise<string | null> {
  if (process.env.AUTO_PUBLIC_IP !== '1' || process.env.NODE_ENV === 'test') return null;
  const hit = await cached<string>('self:external-ip');
  if (hit) return hit;
  try {
    const data = await upstream<{ ip?: string }>('https://api64.ipify.org?format=json', {}, 2200, 1024);
    const ip = canonicalIp(data.ip ?? null);
    if (ip && publicIp(ip)) {
      await saveCache('self:external-ip', ip, 60);
      return ip;
    }
  } catch { /* ignore in offline/restricted environments */ }
  return null;
}

async function fallbackGeo(ip: string): Promise<IpWhoisApi | null> {
  if (process.env.GEOIP_ONLINE_FALLBACK !== '1' || process.env.NODE_ENV === 'test') return null;
  const cacheKey = `geo:${ip}`;
  const hit = await cached<IpWhoisApi>(cacheKey);
  if (hit) return hit;
  try {
    const data = await upstream<IpWhoisApi>(`https://ipwho.is/${encodeURIComponent(ip)}`, {}, 3000, 32_768);
    if (data && data.success !== false) {
      await saveCache(cacheKey, data, 21_600);
      return data;
    }
  } catch { /* offline or rate-limited */ }
  return null;
}

export async function lookupIpProfile(ip: string | null, detectedVia: 'direct' | 'external' = 'direct'): Promise<IpProfile> {
  const isPublic = publicIp(ip);
  const family = ip ? isIP(ip) : 0;

  if (!ip || !isPublic) {
    const privacy = evaluatePrivacy({ isTor: false });
    return {
      ip,
      scope: ip ? 'local' : 'unavailable',
      detectedVia,
      family: family === 4 || family === 6 ? family : null,
      ptr: null,
      country: null,
      countryCode: null,
      region: null,
      city: null,
      postal: null,
      lat: null,
      lon: null,
      timezone: null,
      utcOffset: null,
      currency: null,
      callingCode: null,
      radiusKm: null,
      asn: null,
      organization: null,
      isp: null,
      domain: null,
      cidr: null,
      networkType: null,
      privacy,
      geoSource: null,
      observedAt: observed(),
      node: nodeName(),
    };
  }

  const [city, asn, isp, classification, ptr, torFlag, lite] = await Promise.all([
    database<CityResponse>(localDb('CITY'), ip),
    asnFor(ip),
    database<ProviderResponse>(process.env.GEOIP_ISP_DB, ip),
    database<NetworkResponse>(process.env.GEOIP_NETWORK_DB, ip),
    new Resolver({ timeout: 900, tries: 1 }).reverse(ip).then((names) => names[0] || null).catch(() => null),
    isTorExitNode(ip),
    database<IpinfoLite>(ipinfoPath() ?? undefined, ip),
  ]);

  // If local MMDB databases are missing or incomplete, enrich via cached HTTPS fallback
  const needsFallback = !city || !asn;
  const online = needsFallback ? await fallbackGeo(ip) : null;

  const country = city?.country?.names?.en ?? online?.country ?? null;
  const countryCode = city?.country?.iso_code ?? online?.country_code ?? null;
  const region = city?.subdivisions?.[0]?.names?.en ?? online?.region ?? null;
  const cityName = city?.city?.names?.en ?? online?.city ?? null;
  const postal = city?.postal?.code ?? online?.postal ?? null;
  const lat = city?.location?.latitude ?? online?.latitude ?? null;
  const lon = city?.location?.longitude ?? online?.longitude ?? null;
  const timezone = city?.location?.time_zone ?? online?.timezone?.id ?? null;
  const utcOffset = online?.timezone?.utc ?? null;
  const currency = online?.currency?.code ? `${online.currency.code}${online.currency.symbol ? ` (${online.currency.symbol})` : ''}` : null;
  const callingCode = online?.calling_code ? `+${online.calling_code.replace(/^\+/, '')}` : null;
  const radiusKm = city?.location?.accuracy_radius ?? null;
  const liteAsn = /^AS(\d{1,10})$/.exec(lite?.asn ?? '')?.[1];
  const asnNumber = asn?.autonomous_system_number ?? (liteAsn ? Number(liteAsn) : null) ?? online?.connection?.asn ?? null;
  const organization = asn?.autonomous_system_organization ?? lite?.as_name ?? online?.connection?.org ?? null;
  const ispName = isp?.isp ?? online?.connection?.isp ?? null;
  const domain = online?.connection?.domain ?? lite?.as_domain ?? null;
  const intel = localIntel(ip, asnNumber, lite);
  const tags = intel?.tags ?? [];

  const privacy = evaluatePrivacy({
    isTor: torFlag || Boolean(classification?.is_tor_exit_node),
    mmdbVpn: classification?.is_anonymous_vpn || vpnNetwork(tags),
    mmdbProxy: Boolean(classification?.is_public_proxy || classification?.is_residential_proxy),
    mmdbHosting: classification?.is_hosting_provider || tags.includes('vpsh') || tags.includes('cdn'),
    organization,
    isp: ispName,
    ptr,
    ip,
  });

  if (intel?.drop) {
    privacy.reasons.push(`Мережа ${intel.drop.cidr} у списку Spamhaus DROP${intel.drop.sblid ? ` (${intel.drop.sblid})` : ''}`);
    privacy.riskLevel = 'high';
  }

  const flags = [
    intel?.drop && 'Spamhaus DROP',
    privacy.isTor && 'Tor',
    privacy.isVpn && 'VPN',
    privacy.isProxy && 'Proxy',
    privacy.isHosting && 'Дата-центр / Хостинг',
  ].filter(Boolean);

  const geoSources = [
    (city && !process.env.GEOIP_CITY_DB || asn && !process.env.GEOIP_ASN_DB) ? 'DB-IP' : (city || asn) ? 'Локальна MMDB' : null,
    lite ? 'IPinfo Lite' : null,
    online ? 'ipwho.is' : null,
  ].filter(Boolean);

  return {
    ip,
    scope: 'public',
    detectedVia,
    family: family === 4 || family === 6 ? family : null,
    ptr,
    country,
    countryCode,
    region,
    city: cityName,
    postal,
    lat,
    lon,
    timezone,
    utcOffset,
    currency,
    callingCode,
    radiusKm,
    asn: asnNumber,
    organization,
    isp: ispName,
    domain,
    cidr: null,
    networkType: flags.join(' · ') || null,
    privacy,
    geoSource: geoSources.join(' + ') || null,
    ...(intel ? { intel } : {}),
    observedAt: observed(),
    node: nodeName(),
  };
}

export async function identity(request: Request): Promise<Identity> {
  const directIp = clientIp(request);
  let targetIp = directIp;
  let detectedVia: 'direct' | 'external' = 'direct';

  if (!publicIp(directIp)) {
    const ext = await detectExternalPublicIp();
    if (ext) {
      targetIp = ext;
      detectedVia = 'external';
    }
  }

  const profile = await lookupIpProfile(targetIp, detectedVia);
  return {
    ...profile,
    probes: { v4: optionalHttps(process.env.IPV4_PROBE_URL), v6: optionalHttps(process.env.IPV6_PROBE_URL) },
    requestHeaders: extractRequestHeaders(request),
  };
}

function localIntel(ip: string, asnNumber: number | null, lite: IpinfoLite | null): IpIntel | undefined {
  const bgp = asnNumber ? asnInfo(asnNumber) : null;
  const tags: string[] = asnNumber ? asnTags(asnNumber) : [];
  const drop = dropFor(ip);
  const tor = torExit(ip);
  const sources: IpIntel['sources'] = [];
  if (lite) sources.push('ipinfo');
  if (bgp || tags.length) sources.push('bgp.tools');
  if (drop !== undefined) sources.push('spamhaus');
  if (tor !== null) sources.push('tor');
  if (!sources.length) return undefined;
  return {
    asName: bgp?.name || lite?.as_name || null,
    asDomain: lite?.as_domain || null,
    asClass: bgp?.class && bgp.class !== 'Unknown' ? bgp.class : null,
    tags,
    drop: drop ?? null,
    sources,
  };
}
