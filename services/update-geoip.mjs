import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { setTimeout as wait } from 'node:timers/promises';
import maxmind from 'maxmind';

const directory = process.env.GEOIP_DATA_DIR || 'data';
const watch = process.argv.includes('--watch');
const explicit = process.argv.slice(2).find((value) => value !== '--watch');
if (explicit && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(explicit)) throw new Error('Use YYYY-MM for a DB-IP release.');
await mkdir(directory, { recursive: true });
async function update(kind, period) {
  const target = join(directory, `dbip-${kind}-lite.mmdb`);
  const staged = `${target}.${process.pid}.tmp`;
  const stamp = `${target}.release`;
  if (watch && await readFile(stamp, 'utf8').catch(() => '') === period && await maxmind.open(target).catch(() => null)) return;
  try {
    const response = await fetch(`https://download.db-ip.com/free/dbip-${kind}-lite-${period}.mmdb.gz`, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body) throw new Error(`DB-IP ${kind} returned ${response.status}`);
    let total = 0;
    const bound = new Transform({ transform(chunk, _encoding, done) {
      total += chunk.length;
      done(total > 120 * 1024 * 1024 ? new Error('Database exceeds expected size') : null, chunk);
    } });
    await pipeline(Readable.fromWeb(response.body), createGunzip(), bound, createWriteStream(staged, { flags: 'wx' }));
    const reader = await maxmind.open(staged);
    if (!reader.get('8.8.8.8')) throw new Error(`No IPv4 records found in DB-IP ${kind}`);
    await rename(staged, target);
    await writeFile(stamp, period);
    console.log(`Updated ${basename(target)} (${period})`);
  } finally { await unlink(staged).catch(() => {}); }
}

do {
  const period = explicit || new Date().toISOString().slice(0, 7);
  try { for (const kind of ['city', 'asn']) await update(kind, period); }
  catch (error) {
    if (!watch) throw error;
    console.error('GeoIP update failed:', error.message);
  }
  if (watch) await wait(86_400_000);
} while (watch);
