import { randomBytes } from 'node:crypto';
import { ApiFailure, domainName, rateKey, shared } from './base';

function configuredZone() {
  if (!process.env.REDIS_URL || !process.env.DNS_PROBE_ZONE) return null;
  try { return domainName(process.env.DNS_PROBE_ZONE); } catch { return null; }
}

export const dnsProbeEnabled = () => !!configuredZone();

async function connection() {
  const redis = await shared();
  if (!redis?.isReady) throw new ApiFailure(503, 'Сховище DNS-спостережень недоступне.');
  return redis;
}

export async function dnsChallenge(request: Request) {
  const zone = configuredZone();
  if (!zone) throw new ApiFailure(503, 'Контрольовану DNS-зону не налаштовано.');
  const redis = await connection();
  const id = randomBytes(16).toString('hex');
  await redis.set(`netdiag:dns:${id}`, rateKey(request), { EX: 90 });
  return { id, name: `${id}.${zone}` };
}

export async function dnsObservation(request: Request, id: string | null) {
  if (!id || !/^[a-f0-9]{32}$/.test(id)) throw new ApiFailure(400, 'Некоректний ідентифікатор перевірки.');
  const redis = await connection();
  const owner = await redis.get(`netdiag:dns:${id}`);
  if (owner !== rateKey(request)) throw new ApiFailure(404, 'DNS-перевірка завершилася або не існує.');
  return { resolvers: (await redis.sMembers(`netdiag:dns:seen:${id}`)).slice(0, 24).sort() };
}
