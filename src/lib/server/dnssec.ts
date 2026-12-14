import { decode, encode } from 'dns-packet';
import { readBounded } from './base';

export async function wire(name: string, type: string, endpoint = 'https://cloudflare-dns.com/dns-query') {
  const packet = encode({ type: 'query', flags: 256, questions: [{ name, type }],
    additionals: [{ type: 'OPT', name: '.', udpPayloadSize: 1232, flags: 32768, options: [] }] });
  const response = await fetch(endpoint, { method: 'POST', redirect: 'error', cache: 'no-store',
    headers: { Accept: 'application/dns-message', 'Content-Type': 'application/dns-message' },
    body: new Uint8Array(packet), signal: AbortSignal.timeout(2200) });
  if (!response.ok) throw new Error('DNSSEC query failed');
  return decode(Buffer.from(await readBounded(response.body, 65536)));
}

export async function unsignedZone(name: string) {
  try {
    const soa = await wire(name, 'SOA');
    const zone = [...soa.answers, ...soa.authorities].find((record) => record.type === 'SOA')?.name;
    if (!zone || soa.rcode !== 'NOERROR') return false;
    const ds = await wire(zone, 'DS');
    return ds.rcode === 'NOERROR' && ds.flag_ad && !ds.answers.some((record) => record.type === 'DS');
  } catch { return false; }
}

export async function dnssecFailed(name: string, type: string) {
  try {
    const packet = await wire(name, type);
    return packet.rcode === 'SERVFAIL' && packet.additionals.some((record) => record.options?.some(({ code, data }) =>
      code === 15 && data && data.length >= 2 && [6, 7, 8, 9, 10, 11, 12].includes(data.readUInt16BE())));
  } catch { return false; }
}
