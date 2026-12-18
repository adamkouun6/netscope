export const DNS_TYPES = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'CAA', 'SRV', 'PTR', 'DS', 'DNSKEY', 'HTTPS'] as const;
export type DnsType = typeof DNS_TYPES[number];

export type ApiError = { error: string };

export type PrivacyFlags = {
  isTor: boolean;
  isVpn: boolean;
  isProxy: boolean;
  isHosting: boolean;
  reasons: string[];
  riskLevel: 'low' | 'medium' | 'high';
};

export type IpProfile = {
  ip: string | null;
  scope: 'public' | 'local' | 'unavailable';
  detectedVia?: 'direct' | 'external';
  family: 4 | 6 | null;
  ptr: string | null;
  country: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  postal: string | null;
  lat: number | null;
  lon: number | null;
  timezone: string | null;
  utcOffset: string | null;
  currency: string | null;
  callingCode: string | null;
  radiusKm: number | null;
  asn: number | null;
  organization: string | null;
  isp: string | null;
  domain: string | null;
  cidr: string | null;
  networkType: string | null;
  privacy: PrivacyFlags;
  geoSource: string | null;
  /** Local public datasets (IPinfo Lite, bgp.tools, Spamhaus DROP, Tor Project). Absent when none are available. */
  intel?: IpIntel;
  observedAt: string;
  node: string;
};

export type IpIntel = {
  asName: string | null;
  asDomain: string | null;
  asClass: string | null;
  tags: string[];
  drop: { cidr: string; sblid: string | null } | null;
  sources: ('ipinfo' | 'bgp.tools' | 'spamhaus' | 'tor')[];
};

export type Identity = IpProfile & {
  probes: { v4: string | null; v6: string | null };
  requestHeaders: Record<string, string>;
};

export type DnsblItem = {
  list: string;
  listed: boolean;
  available: boolean;
  code: string | null;
  ms: number;
};

export type DnsblResult = {
  ip: string;
  checked: number;
  unavailable: number;
  listedCount: number;
  observedAt: string;
  items: DnsblItem[];
};

export type DnsRecordRow = { name: string; type: number; ttl: number | null; data: string };

export type DnsResult = {
  domain: string;
  source: string;
  observedAt: string;
  queries: { type: string; status: string; dnssec: string; records: DnsRecordRow[] }[];
};

export type DnsPropagationResolver = {
  resolver: string;
  ip: string;
  status: string;
  ms: number;
  records: string[];
};

export type DnsPropagationResult = {
  domain: string;
  type: DnsType;
  observedAt: string;
  consistent: boolean;
  results: DnsPropagationResolver[];
};

export type EmailAuditResult = {
  domain: string;
  observedAt: string;
  mxStatus: 'configured'|'null'|'invalid'|'missing'|'unavailable';
  mx: { priority: number; exchange: string }[];
  spf: { present: boolean; record: string | null; policy: string | null };
  dmarc: { present: boolean; record: string | null; policy: string | null };
  dkim?: { selector: string; present: boolean; record: string | null };
};

export type WhoisResult = {
  query: string;
  kind: 'domain' | 'ip' | 'asn';
  source: string;
  observedAt: string;
  registrar?: string | null;
  created?: string | null;
  updated?: string | null;
  expires?: string | null;
  daysUntilExpiry?: number | null;
  dnssec?: string | null;
  statuses: string[];
  nameservers: string[];
  events: { action: string; date: string }[];
  network?: {
    cidr: string | null;
    range: string | null;
    name: string | null;
    handle: string | null;
    country: string | null;
    organization: string | null;
    abuseEmail: string | null;
    rir: string | null;
  };
  raw?: string | null;
};

export type Hop = {
  number: number;
  address: string | null;
  ptr: string | null;
  ms: number | null;
  asn: number | null;
  org: string | null;
  countryCode: string | null;
};

export type PortCheckItem = {
  port: number;
  service: string;
  status: 'open' | 'closed' | 'timeout' | 'unavailable';
  ms: number | null;
};

export type RedirectStep = {
  url: string;
  status: number;
  location: string | null;
  ms: number;
};

export type SiteInspectResult = {
  target: string;
  resolvedIp: string;
  node: string;
  observedAt: string;
  finalUrl: string;
  httpStatus: number | null;
  totalMs: number;
  redirects: RedirectStep[];
  server: string | null;
  contentType: string | null;
  securityHeaders: Record<string, string | null>;
  allHeaders: Record<string, string>;
  tls: {
    version: string | null;
    cipher: string | null;
    subject: string | null;
    issuer: string | null;
    san: string[];
    serialNumber: string | null;
    fingerprint256: string | null;
    validFrom: string | null;
    validUntil: string | null;
    daysRemaining: number | null;
    authorized: boolean;
    verificationError: string | null;
  } | null;
};

export type NetworkResult = { target: string; resolvedIp: string; node: string; observedAt: string } & (
  | { kind: 'ping'; sent: number; received: number; lossPercent: number; min: number | null; avg: number | null; median: number | null; max: number | null; jitter: number | null; samples: number[] }
  | { kind: 'trace'; hops: Hop[] }
  | { kind: 'ports'; items: PortCheckItem[] }
);

export type SpeedMode='quick'|'accurate'|'pro'|'eco'|'auto'|'gigabit'|'adaptive';
export type Direction = {
  parallel?:number;
  estimate?:number;
  slices?:number[];
  distribution?:{p10:number;p50:number;p90:number;trimmed:number};
  early?:boolean;
  failedAt?:number[]; mean:number; stable:number|null; peak:number|null; samples:number[]; latency:(number|null)[];
  duration:number; bytes:number; loadedCount:number; failed:number; attempts:number; capped:boolean;
};
export type SpeedResult = {
    profileKnown?:boolean;
    uploadConfirmation?:'body'|'header'|'status';
    selection?:{download:number;upload:number;budgetMiB:number};
    budgetMiB?:number;
  version?:1|2|2.1|3;
  minimum?:number|null;
  dynamic?:boolean;
  meanDownload?:number;
  meanUpload?:number;
  mode?:SpeedMode;
  streams?:number;
  stages?:[Direction,Direction];
  grade?:string|null;
  score?:number|null;
  interrupted?:boolean;
  external: boolean;
  serverId: import('./nodes').NodeId;
  observedAt: string;
  node: string;
  idle: number | null;
  jitter: number | null;
  download: number;
  upload: number;
  downloadLatency: number | null;
  uploadLatency: number | null;
  responses: number;
  attempts: number;
  bytesTransferred: number;
};

export type MacLookupResult = {
  mac: string;
  prefix: string;
  vendor: string | null;
  source: string;
};

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
