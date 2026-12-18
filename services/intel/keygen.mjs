// One-time creation (or restore) of the blocklist signing key. Runs inside the intel image:
//   docker run --rm -i -v netscope_blocklist-key:/keys netscope-intel:1.0 node services/intel/keygen.mjs [--restore]
// stdin line 1: backup passphrase. With --restore, the rest of stdin is the encrypted backup PEM.
// stdout: keyId, public key (SPKI PEM) and, on create, the ENCRYPTED private-key backup between
// markers. The plain private key is written only to /keys/blocklist.pem (mode 600), never printed.
// An existing key is never replaced: installed apps trust it.
import {createPrivateKey, createPublicKey, generateKeyPairSync} from 'node:crypto';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {keyIdOf} from './blocklists.mjs';

export const BACKUP_START = '-----BACKUP START-----';
export const BACKUP_END = '-----BACKUP END-----';

/**
 * @param {{dir: string, input: string, restore?: boolean}} o
 * @returns {Promise<string>} text for stdout
 */
export async function keygen({dir, input, restore = false}) {
  const path = join(dir, 'blocklist.pem');
  const [first = '', ...rest] = input.split(/\r?\n/);
  const passphrase = first.trim();
  let existing = null;
  try { existing = await readFile(path, 'utf8'); } catch { /* none yet */ }

  if (existing && !restore) {
    const key = createPrivateKey(existing);
    return `EXISTS keyId=${keyIdOf(key)}\n${publicPem(key)}\n`;
  }
  // PKCS#8 export uses PBKDF2 with few iterations: compensate with a long passphrase.
  if (passphrase.length < 16) throw new Error('passphrase must be at least 16 characters');
  let key;
  if (restore) {
    if (existing) throw new Error('a key already exists on the server; refusing to overwrite');
    key = createPrivateKey({key: rest.join('\n'), format: 'pem', passphrase});
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('backup is not a P-256 key');
  } else {
    key = generateKeyPairSync('ec', {namedCurve: 'prime256v1'}).privateKey;
  }
  const tmp = `${path}.tmp`;
  await writeFile(tmp, key.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600});
  await rename(tmp, path);
  let out = `${restore ? 'RESTORED' : 'CREATED'} keyId=${keyIdOf(key)}\n${publicPem(key)}\n`;
  if (!restore) {
    const backup = String(key.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase})).trim();
    out += `${BACKUP_START}\n${backup}\n${BACKUP_END}\n`;
  }
  return out;
}

function publicPem(key) {
  return String(createPublicKey(key).export({type: 'spki', format: 'pem'})).trim();
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  process.stdout.write(await keygen({
    dir: process.env.BLOCKLIST_KEY_DIR || '/keys',
    input: Buffer.concat(chunks).toString('utf8'),
    restore: process.argv.includes('--restore'),
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`keygen failed: ${error?.message || error}`); process.exit(1); });
}
