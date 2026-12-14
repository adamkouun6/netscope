import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiFailure, limit, rateKey } from './base';

export const speedBytes = 4 * 1024 * 1024;
const secret = process.env.SPEED_SECRET || randomBytes(32);
let payload: Uint8Array<ArrayBuffer> | undefined;

function sign(value: string) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export function issueSpeedToken(request: Request) {
  const nonce = randomBytes(12).toString('hex');
  const value = `${Date.now() + 90_000}.${nonce}.${rateKey(request)}`;
  return `${value}.${sign(value)}`;
}

export async function allowTransfer(request: Request, direction: string) {
  const token = request.headers.get('x-speed-token') || '';
  const parts = token.split('.');
  if (parts.length !== 4) throw new ApiFailure(400, 'Почніть новий тест швидкості.');
  const [expiry, nonce, client, mac] = parts;
  if (
    !/^\d{13}$/.test(expiry) ||
    Number(expiry) <= Date.now() ||
    !/^[a-f0-9]{24}$/.test(nonce) ||
    client !== rateKey(request) ||
    !/^[a-zA-Z0-9_-]{43}$/.test(mac) ||
    !timingSafeEqual(Buffer.from(mac), Buffer.from(sign(`${expiry}.${nonce}.${client}`)))
  ) {
    throw new ApiFailure(400, 'Час дії тесту вичерпано. Почніть новий тест.');
  }
  // Allow up to 4 parallel/sequential chunks per direction within a single session token
  await limit(`speed-transfer:${direction}:${nonce}`, 4, 180, Number(expiry));
  await limit(`speed-transfer:${direction}:node`, 180, 60);
}

export function downloadPayload(size=speedBytes) {
  if(!Number.isInteger(size)||size<65536||size>speedBytes)throw new ApiFailure(400,'Неприпустимий обсяг тесту.');
  if (!payload) {
    payload = new Uint8Array(speedBytes);
    payload.set(randomBytes(speedBytes));
  }
  return new Response(payload.subarray(0,size), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
      'Cache-Control': 'no-store, no-transform',
      'Content-Encoding': 'identity',
    },
  });
}

export async function countUpload(request: Request) {
  if (!request.body) throw new ApiFailure(400, 'Дані тесту відсутні.');
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > speedBytes) throw new ApiFailure(413, 'Ліміт трафіку тесту перевищено.');
  const reader = request.body.getReader();
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > speedBytes) throw new ApiFailure(413, 'Ліміт трафіку тесту перевищено.');
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  if (bytes < 64 * 1024) throw new ApiFailure(400, 'Завантаження завершилося достроково.');
  return bytes;
}
