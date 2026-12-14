export type Ipv4SubnetInfo = {
  ip: string;
  cidr: number;
  mask: string;
  wildcard: string;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  totalAddresses: number;
  usableHosts: number;
  ipClass: string;
  scope: string;
  decimal: number;
  hex: string;
  binary: string;
  ipv6Mapped: string;
};

function ipToUint32(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    result = ((result << 8) | num) >>> 0;
  }
  return result;
}

function uint32ToIp(value: number): string {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ].join('.');
}

function uint32ToBinary(value: number): string {
  return [24, 16, 8, 0]
    .map((shift) => ((value >>> shift) & 255).toString(2).padStart(8, '0'))
    .join('.');
}

export function calculateIpv4Subnet(input: string, prefixOverride?: number): Ipv4SubnetInfo | null {
  const cleaned = input.trim();
  const [ipPart, prefixPart] = cleaned.split('/');
  const ipNum = ipToUint32(ipPart || '');
  if (ipNum === null) return null;

  const cidr = prefixOverride !== undefined
    ? prefixOverride
    : prefixPart !== undefined
      ? Number(prefixPart)
      : 24;
  if (!Number.isInteger(cidr) || cidr < 0 || cidr > 32) return null;

  const maskNum = cidr === 0 ? 0 : (0xffffffff << (32 - cidr)) >>> 0;
  const wildcardNum = (~maskNum) >>> 0;
  const networkNum = (ipNum & maskNum) >>> 0;
  const broadcastNum = (networkNum | wildcardNum) >>> 0;
  const totalAddresses = 2 ** (32 - cidr);
  const usableHosts = cidr === 32 ? 1 : cidr === 31 ? 2 : Math.max(0, totalAddresses - 2);
  const firstHostNum = cidr >= 31 ? networkNum : (networkNum + 1) >>> 0;
  const lastHostNum = cidr >= 31 ? broadcastNum : (broadcastNum - 1) >>> 0;

  const firstOctet = (ipNum >>> 24) & 255;
  const secondOctet = (ipNum >>> 16) & 255;
  const ipClass = firstOctet < 128 ? 'A' : firstOctet < 192 ? 'B' : firstOctet < 224 ? 'C' : firstOctet < 240 ? 'D (Multicast)' : 'E (Зарезервовано)';

  let scope = 'Публічна (Глобальна)';
  if (firstOctet === 10 || (firstOctet === 172 && secondOctet >= 16 && secondOctet <= 31) || (firstOctet === 192 && secondOctet === 168)) {
    scope = 'Приватна (RFC 1918)';
  } else if (firstOctet === 127) {
    scope = 'Loopback (Локальна)';
  } else if (firstOctet === 169 && secondOctet === 254) {
    scope = 'Link-Local (APIPA)';
  } else if (firstOctet === 100 && secondOctet >= 64 && secondOctet <= 127) {
    scope = 'CGNAT (RFC 6598)';
  } else if (firstOctet >= 224) {
    scope = 'Multicast / Зарезервована';
  }

  const hexFull = ipNum.toString(16).toUpperCase().padStart(8, '0');
  const ipv6Mapped = `::ffff:${hexFull.slice(0, 4).toLowerCase()}:${hexFull.slice(4).toLowerCase()}`;

  return {
    ip: uint32ToIp(ipNum),
    cidr,
    mask: uint32ToIp(maskNum),
    wildcard: uint32ToIp(wildcardNum),
    network: uint32ToIp(networkNum),
    broadcast: uint32ToIp(broadcastNum),
    firstHost: uint32ToIp(firstHostNum),
    lastHost: uint32ToIp(lastHostNum),
    totalAddresses,
    usableHosts,
    ipClass,
    scope,
    decimal: ipNum,
    hex: `0x${hexFull}`,
    binary: uint32ToBinary(ipNum),
    ipv6Mapped,
  };
}
