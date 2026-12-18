// /blocklists and /en/blocklists: what the NetScope app's blocklists contain, where they come
// from and under which licence. Server-rendered without scripts (static CSP applies).
// Data: BLOCKLIST_DIR/v1/manifest.json written by services/intel/blocklists.mjs.
import {readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {layout} from './info.mjs';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,80}\.(bin\.gz|txt\.gz|txt|pem|mjs)$/;
/** @type {{checkedAt: number, version: string | null, manifest: any}} */
let cached = {checkedAt: 0, version: null, manifest: null};

/** @returns {any} */
export function readManifest() {
  const now = Date.now();
  if (now - cached.checkedAt < 60_000) return cached.manifest;
  cached.checkedAt = now;
  try {
    const path = join(process.env.BLOCKLIST_DIR || join('data', 'blocklists'), 'v1', 'manifest.json');
    const info = statSync(path);
    const version = `${info.mtimeMs}-${info.size}`;
    if (version !== cached.version) cached = {checkedAt: now, version, manifest: JSON.parse(readFileSync(path, 'utf8'))};
  } catch { /* keep the last good copy, or null before the first build */ }
  return cached.manifest;
}

export function resetManifestCache() { cached = {checkedAt: 0, version: null, manifest: null}; }

const fileLink = (name, label) => SAFE_FILE.test(String(name)) ? `<a class="mail" href="/blocklists/v1/${name}">${label}</a>` : '';
const number = (n, en) => Number(n).toLocaleString(en ? 'en-US' : 'uk-UA');

export function renderBlocklists(manifest, en) {
  const t = (uk, enText) => (en ? enText : uk);
  const title = t('Списки блокування NetScope', 'NetScope blocklists');
  const about = t(
    'Які домени блокує Android-додаток NetScope: категорії, кількість записів, джерела й ліцензії.',
    'What the NetScope Android app blocks: categories, entry counts, sources and licences.');
  const groups = [['ads', t('Реклама й трекери', 'Ads & trackers')], ['threats', t('Загрози', 'Threats')], ['native', t('Трекери виробників', 'Vendor trackers')]];
  let body = `<h1>${title}</h1><p>${about}</p>`
    + `<h2>${t('Як це працює', 'How it works')}</h2>`
    + `<p>${t(
      'Ці списки призначені для Android-додатка NetScope (підтримка з’явиться в наступній версії). Додаток раз на добу завантажуватиме їх лише з netscope.org.uk і перевірятиме підпис. Домени перевіряються на телефоні: сервер не бачить, які сайти ви відкриваєте. Кожен запис блокує домен і всі його піддомени.',
      'These lists are made for the NetScope Android app (support arrives in its next version). Once a day the app will download them only from netscope.org.uk and check their signature. Domains are checked on the phone: the server never sees which sites you open. Each entry blocks the domain and all its subdomains.')}</p>`;
  if (!manifest?.categories?.length) {
    body += `<p>${t('Списки ще готуються. Зазирніть пізніше.', 'The lists are being prepared. Please check back later.')}</p>`;
    return layout({en, title, about, path: 'blocklists', body, noindex: true});
  }
  for (const [group, label] of groups) {
    const items = manifest.categories.filter((c) => c.group === group);
    if (!items.length) continue;
    body += `<h2>${label}</h2>`;
    for (const c of items) {
      const name = esc(c.name?.[en ? 'en' : 'uk'] ?? c.id);
      const links = [fileLink(c.text, t('список доменів', 'domain list')), fileLink(c.file, t('формат для додатка', 'app format'))].filter(Boolean).join(' · ');
      body += `<p><b>${name}</b>${c.default ? ` · ${t('увімкнено за замовчуванням', 'on by default')}` : ''}<br>`
        + `${number(c.count, en)} ${t('доменів', 'domains')} · ${esc(c.source?.list ?? '')}${c.source?.version ? ` · ${t('версія', 'version')} ${esc(c.source.version)}` : ''}${links ? `<br>${links}` : ''}</p>`;
    }
  }
  body += `<h2>${t('Джерела й ліцензія', 'Sources and licence')}</h2>`
    + `<p>${t('Усі категорії взято з', 'All categories come from')} <a class="mail" href="https://github.com/hagezi/dns-blocklists">HaGeZi DNS Blocklists</a> `
    + `${t('і поширюються за ліцензією', 'and are distributed under the')} ${fileLink(manifest.license?.file, 'GNU GPL v3.0') || '<a class="mail" href="https://www.gnu.org/licenses/gpl-3.0.html">GNU GPL v3.0</a>'}${en ? ' licence' : ''}. `
    + `${t(
      'HaGeZi зводить дані з десятків відкритих джерел; рекламні категорії значною мірою спираються на списки фільтрів спільноти, зокрема AdGuard. Код і сервери AdGuard NetScope не використовує.',
      'HaGeZi combines dozens of open sources; the ad categories rely heavily on community filter lists, including AdGuard’s. NetScope uses no AdGuard code or servers.')} `
    + `<a class="mail" href="https://github.com/hagezi/dns-blocklists/blob/main/sources.md">${t('Повний перелік джерел', 'Full list of sources')}</a>.</p>`
    + `<p>${t('Зміни NetScope: щоб не зламати', 'NetScope changes: to avoid breaking the names in the')} ${fileLink(manifest.allowlist?.file, t('імена зі списку дозволених', 'allowlist'))} ${t(
      '(сервіси Android, Дія, банки, оператори), прибрано записи для них самих і для ширших доменів, що їх покривали; піддомени-трекери цих сервісів, що є в списку окремим записом, лишаються заблокованими. Також прибрано записи, вже покриті ширшим доменом. Скрипт збирання опубліковано поруч зі списками',
      '(Android services, Diia, banks, operators), entries for those names and for parent domains covering them are removed; tracker subdomains of these services that have their own entry stay blocked. Entries already covered by a parent domain are removed too. The build script is published next to the lists')} (${fileLink('blocklists.mjs', 'blocklists.mjs').replace('/v1/blocklists.mjs', '/v1/source/blocklists.mjs')}).</p>`
    + `<p><small>${t('Оновлено', 'Updated')}: ${esc(String(manifest.generatedAt ?? '').slice(0, 16).replace('T', ' '))} UTC · ${t('ключ підпису', 'signing key')} ${fileLink(manifest.publicKey, esc(manifest.keyId ?? ''))} (ECDSA P-256)</small></p>`;
  return layout({en, title, about, path: 'blocklists', body});
}

/** Request handler: returns true when it answered. */
export function blocklistPages(req, res) {
  const path = (req.url || '').split('?')[0];
  const m = /^\/(en\/)?blocklists\/?$/.exec(path);
  if (!m) return false;
  if (path.endsWith('/')) {
    res.writeHead(308, {Location: `${m[1] ? '/en' : ''}/blocklists`});
    res.end();
    return true;
  }
  res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=900', 'X-Content-Type-Options': 'nosniff'});
  res.end(req.method === 'HEAD' ? undefined : renderBlocklists(readManifest(), Boolean(m[1])));
  return true;
}
