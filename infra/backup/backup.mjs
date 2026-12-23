// Encrypted copy of the netcup server's data on this Windows PC. See README.md.
//   node backup.mjs install | run | verify [file] | restore <file> <empty folder>
import {spawnSync} from 'node:child_process';
import {createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync} from 'node:crypto';
import {appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';

const home = join(homedir(), 'NetScope-backup');
const copies = join(home, 'copies');
// Next to the signing key backup, apart from the copies: a copied "copies" folder stays unreadable.
const passwordFile = join(homedir(), 'NetScope-keys', 'backup-password.txt');
const server = 'root@152.53.114.235';
const magic = Buffer.from('NSBACKUP1');
const pattern = /^netscope-\d{4}-\d\d-\d\dT\d{6}Z\.nsb$/;
const required = ['env', 'umami.dump', 'dump.rdb', 'blocklist.pem', 'analytics/status.json'];

// Everything that cannot be rebuilt from Git. GeoIP, blocklists and intel data are downloaded again.
const collect = `set -euo pipefail
umask 077
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir "$T/b"; B=$T/b
cp /opt/netscope/.env "$B/env"
docker exec netscope-umami-db-1 pg_dump -U umami -Fc umami > "$B/umami.dump"
docker exec -i netscope-umami-db-1 pg_restore -l < "$B/umami.dump" > /dev/null
[ "$(docker exec netscope-cache-1 redis-cli SAVE)" = OK ]
docker cp -q netscope-cache-1:/data/dump.rdb "$B/dump.rdb"
docker cp -q netscope-intel-sync-1:/keys/blocklist.pem "$B/blocklist.pem"
docker cp -q netscope-analytics-1:/app/public/analytics "$B/analytics"
docker cp -q netscope-gateway-1:/data/caddy "$B/caddy"
cd "$B"
find . -type f ! -name SHA256SUMS -print0 | xargs -0 sha256sum > "$T/sums"
mv "$T/sums" SHA256SUMS
tar --format=ustar -czf - .
`;

export function encrypt(data, password) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([magic, salt, iv, cipher.getAuthTag(), body]);
}

export function decrypt(file, password) {
  if (!file.subarray(0, 9).equals(magic)) throw new Error('Це не копія NetScope.');
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(password, file.subarray(9, 25), 32), file.subarray(25, 37), {authTagLength: 16});
  decipher.setAuthTag(file.subarray(37, 53));
  try { return Buffer.concat([decipher.update(file.subarray(53)), decipher.final()]); }
  catch { throw new Error('Хибний пароль або пошкоджений файл.'); }
}

/** Regular files of a ustar archive: name -> contents. */
export function untar(gz) {
  const tar = gunzipSync(gz), files = new Map();
  const text = (from, size) => tar.toString('utf8', from, from + size).replace(/\0.*$/s, '');
  for (let at = 0; at + 512 <= tar.length && tar[at];) {
    const size = parseInt(text(at + 124, 12).trim() || '0', 8), type = text(at + 156, 1) || '0';
    const name = [text(at + 345, 155), text(at, 100)].filter(Boolean).join('/').replace(/^\.\//, '');
    if (type === '0') {
      if (name.split('/').includes('..') || /^\/|\\|:/.test(name)) throw new Error('Небезпечна назва в архіві: ' + name);
      files.set(name, tar.subarray(at + 512, at + 512 + size));
    } else if (type !== '5') throw new Error('Невідомий запис в архіві: ' + name);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** Every file must match the checksum made on the server. */
export function check(files) {
  const sums = new Map((files.get('SHA256SUMS')?.toString() ?? '').trim().split('\n').map(l => [l.slice(66).replace(/^\.\//, ''), l.slice(0, 64)]));
  for (const name of required) if (!files.get(name)?.length) throw new Error('У копії немає ' + name);
  for (const [name, data] of files) {
    if (name !== 'SHA256SUMS' && createHash('sha256').update(data).digest('hex') !== sums.get(name)) throw new Error('Контрольна сума не збігається: ' + name);
  }
  if (sums.size !== files.size - 1) throw new Error('Копія неповна.');
  return files;
}

/** Names to delete: keeps the newest 30 copies and the newest copy of each of the last 12 months. */
export function expired(names) {
  const sorted = names.filter(n => pattern.test(n)).sort().reverse();
  const months = new Map();
  for (const n of sorted) if (!months.has(n.slice(9, 16))) months.set(n.slice(9, 16), n);
  const keep = new Set([...sorted.slice(0, 30), ...[...months.values()].slice(0, 12)]);
  return sorted.filter(n => !keep.has(n));
}

const list = () => existsSync(copies) ? readdirSync(copies).filter(n => pattern.test(n)).sort() : [];
const time = name => Date.parse(name.slice(9).replace(/T(\d\d)(\d\d)(\d\d)Z\.nsb$/, 'T$1:$2:$3Z'));
const read = file => check(untar(decrypt(readFileSync(file), password())));
function password() {
  if (!existsSync(passwordFile)) throw new Error('Немає пароля копій: ' + passwordFile);
  return readFileSync(passwordFile, 'utf8').trim();
}
function log(text) {
  const line = new Date().toISOString() + ' ' + text;
  console.log(line);
  mkdirSync(home, {recursive: true});
  appendFileSync(join(home, 'backup.log'), line + '\n');
}

function run() {
  const secret = password();
  const ssh = spawnSync('C:\\Windows\\System32\\OpenSSH\\ssh.exe', ['-T', '-i', join(homedir(), '.ssh', 'netcup_netscope'), '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', server, 'bash -s'], {input: collect, maxBuffer: 1 << 30, timeout: 600000, windowsHide: true});
  if (ssh.status !== 0) throw new Error('Сервер не віддав копію: ' + (ssh.stderr?.toString().trim().slice(-300) || ssh.error?.message));
  mkdirSync(copies, {recursive: true});
  const name = 'netscope-' + new Date().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '') + '.nsb';
  const temporary = join(copies, name + '.part');
  try {
    writeFileSync(temporary, encrypt(ssh.stdout, secret), {flag: 'wx'});
    const files = read(temporary); // read back from disk before it counts as a copy
    renameSync(temporary, join(copies, name));
    for (const old of expired(list())) rmSync(join(copies, old));
    log(`OK ${name}: файлів ${files.size}, усього копій ${list().length}`);
  } finally { rmSync(temporary, {force: true}); }
}

function install() {
  mkdirSync(copies, {recursive: true});
  mkdirSync(dirname(passwordFile), {recursive: true});
  if (!existsSync(passwordFile)) {
    if (list().length) throw new Error('Копії є, а пароля немає: поверніть ' + passwordFile);
    writeFileSync(passwordFile, randomBytes(32).toString('base64url') + '\n', {flag: 'wx', mode: 0o600});
    console.log('Створено пароль копій: ' + passwordFile);
  }
  // The task uses its own copy of this script, so switching Git branches cannot break it.
  const script = join(home, 'backup.mjs'), self = fileURLToPath(import.meta.url);
  if (resolve(self) !== resolve(script)) copyFileSync(self, script);
  const quote = s => "'" + s.replace(/'/g, "''") + "'";
  const command = `$ErrorActionPreference='Stop'
$a=New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ${quote(`--headless "${process.execPath}" "${script}" run`)}
$t=New-ScheduledTaskTrigger -Daily -At 13:00
$s=New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
Register-ScheduledTask -TaskName 'NetScope backup' -Description 'Encrypted daily copy of the NetScope server data' -Action $a -Trigger $t -Settings $s -Force | Out-Null`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {encoding: 'utf8'});
  if (r.status) throw new Error('Завдання не створено: ' + r.stderr);
  console.log('Щоденне завдання «NetScope backup» створено (13:00 або щойно комп’ютер увімкнеться).');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, file, target] = process.argv.slice(2);
  try {
    if (command === 'install') install();
    else if (command === 'run') run();
    else if (command === 'verify') {
      const path = file ?? (list().length ? join(copies, list().at(-1)) : '');
      if (!path) throw new Error('Копій ще немає.');
      for (const [name, data] of read(path)) console.log(String(data.length).padStart(10), name);
      console.log('Копія справна: ' + path);
    } else if (command === 'restore' && file && target) {
      if (existsSync(target) && readdirSync(target).length) throw new Error('Тека має бути порожньою: ' + target);
      for (const [name, data] of read(file)) {
        const path = join(target, name);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, data, {flag: 'wx', mode: 0o600});
      }
      console.log('Розшифровано в ' + resolve(target) + '. Там є паролі й ключі: видаліть теку після відновлення.');
    } else throw new Error('Команди: install | run | verify [файл] | restore <файл> <порожня тека>');
  } catch (e) {
    process.exitCode = 1;
    if (command !== 'run') console.error(e.message);
    else {
      log('ПОМИЛКА ' + e.message);
      const last = list().at(-1);
      // One missed day is normal for a PC; three days without a copy is not.
      if (!last || Date.now() - time(last) > 3 * 86400000)
        spawnSync('msg.exe', ['*', 'NetScope: резервної копії немає понад 3 дні. Деталі: ' + join(home, 'backup.log')], {windowsHide: true});
    }
  }
}
