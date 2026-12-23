// Server-rendered pages for autonomous systems: /asn/<n> and /en/asn/<n>, plus /sitemap-asn.xml.
// Plain HTML without scripts, so the static CSP applies unchanged.
import {readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {layout} from './info.mjs';
import {asnInfo, asnTags} from './intel/data.mjs';

const ORIGIN = 'https://netscope.org.uk';
let ripe = {checkedAt: 0, version: null, map: new Map(), modified: null};

/** Ukrainian ASNs from the analytics dataset (RIPE NCC): [ "AS2601", "Org", "Так" ]. */
export function ukrainianAsns() {
  const now = Date.now();
  if (now - ripe.checkedAt < 60_000) return ripe.map;
  ripe.checkedAt = now;
  try {
    const path = join(process.env.ANALYTICS_DIR || join('public', 'analytics'), 'asn.json');
    const info = statSync(path);
    const version = `${info.mtimeMs}-${info.size}`;
    if (version === ripe.version) return ripe.map;
    const map = new Map();
    for (const row of JSON.parse(readFileSync(path, 'utf8'))) {
      const n = Number(/^AS(\d{1,10})$/.exec(row?.[0] ?? '')?.[1]);
      if (Number.isSafeInteger(n) && n > 0) map.set(n, {org: String(row[1] ?? '').slice(0, 200), visible: row[2] === 'Так'});
    }
    ripe = {checkedAt: now, version, map, modified: info.mtime};
  } catch { /* keep the previous copy */ }
  return ripe.map;
}

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

const CLASSES = {
  Eyeball: ['Абонентська мережа (провайдер доступу)', 'Access network (eyeball)'],
  Transit: ['Транзитна мережа', 'Transit network'],
  Content: ['Контент і хостинг', 'Content and hosting'],
};
const TAG_NAMES = {
  cdn: ['CDN', 'CDN'], vpsh: ['VPS-хостинг', 'VPS hosting'], vpn: ['VPN-сервіс', 'VPN service'], tor: ['Вузли Tor', 'Tor nodes'],
  anycast: ['Anycast', 'Anycast'], ddosm: ['Захист від DDoS', 'DDoS mitigation'], mobile: ['Мобільний оператор', 'Mobile operator'],
  gov: ['Державна мережа', 'Government network'], uni: ['Університет / наука', 'University / research'],
};

/** Returns null for unknown ASNs. */
export function asnModel(n) {
  const bgp = asnInfo(n);
  const ua = ukrainianAsns().get(n) ?? null;
  if (!bgp && !ua) return null;
  const tags = asnTags(n);
  return {n, name: bgp?.name || ua?.org || `AS${n}`, org: ua?.org ?? null, cls: bgp?.class ?? null, tags, ua, indexable: indexable(ua, bgp, tags)};
}

/** Index a page only when it says more than the registry row: a visible Ukrainian ASN with a known network type or tags. */
function indexable(ua, bgp, tags) {
  return Boolean(ua?.visible && (CLASSES[bgp?.class] || tags.length));
}

export function renderAsn(model, en) {
  const i = +en;
  const {n, name, org, cls, tags, ua} = model;
  const title = `AS${n} · ${name}`;
  const about = en
    ? `${name} is autonomous system AS${n}${ua ? ' registered in Ukraine' : ''}: network type, tags and links to BGP data.`
    : `${name} — автономна система AS${n}${ua ? ', зареєстрована в Україні' : ''}: тип мережі, позначки та посилання на дані BGP.`;
  const row = (dt, dd) => `<p><b>${dt}:</b> ${dd}</p>`;
  const facts = [
    row(en ? 'Name' : 'Назва', esc(name)),
    org && org !== name ? row(en ? 'Organisation (RIPE NCC)' : 'Організація (RIPE NCC)', esc(org)) : '',
    row(en ? 'Network type' : 'Тип мережі', esc(CLASSES[cls]?.[i] ?? (en ? 'Unknown' : 'Невідомо'))),
    ua ? row(en ? 'Registered' : 'Реєстрація', en ? 'Ukraine' : 'Україна') : '',
    ua ? row(en ? 'Visible in BGP' : 'Видно в BGP', ua.visible ? (en ? 'Yes' : 'Так') : (en ? 'No' : 'Ні')) : '',
    tags.length ? row(en ? 'Tags' : 'Позначки', tags.map((t) => esc(TAG_NAMES[t]?.[i] ?? t)).join(' · ')) : '',
  ].join('');
  const base = en ? '/en' : '';
  const links = [
    `<a class="mail" href="https://bgp.tools/as/${n}">bgp.tools</a>`,
    `<a class="mail" href="https://stat.ripe.net/AS${n}">RIPEstat</a>`,
    `<a class="mail" href="https://www.peeringdb.com/asn/${n}">PeeringDB</a>`,
  ].join(' · ');
  const body = `<h1>${esc(title)}</h1><p>${esc(about)}</p>${facts}`
    + `<h2>${en ? 'Routing data' : 'Дані маршрутизації'}</h2><p>${links}</p>`
    + `<h2>${en ? 'Check your connection' : 'Перевірте своє з’єднання'}</h2><p><a class="mail" href="${base || '/'}">${en ? 'My IP and network' : 'Мій IP і мережа'}</a> · <a class="mail" href="${base}/speed">${en ? 'Speed test' : 'Тест швидкості'}</a>${ua ? ` · <a class="mail" href="${base}/stats/asn">${en ? 'Autonomous systems of Ukraine' : 'Автономні системи України'}</a>` : ''}</p>`
    + `<p><small>${en ? 'Data' : 'Дані'}: <a class="mail" href="https://bgp.tools/">bgp.tools</a>${ua ? ' · RIPE NCC' : ''}</small></p>`;
  // layout() inserts title/about into <title> and meta tags verbatim: escape upstream names here.
  const crumbs = [['NetScope', `${ORIGIN}${base || '/'}`], ...(ua ? [[en ? 'Autonomous systems of Ukraine' : 'Автономні системи України', `${ORIGIN}${base}/stats/asn`]] : []), [title, `${ORIGIN}${base}/asn/${n}`]];
  const ld = {'@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, item], k) => ({'@type': 'ListItem', position: k + 1, name, item}))};
  return layout({en, title: esc(title), about: esc(about), path: `asn/${n}`, body, noindex: !model.indexable, ld});
}

export function asnSitemap() {
  const map = ukrainianAsns();
  const lastmod = ripe.modified ? `<lastmod>${ripe.modified.toISOString().slice(0, 10)}</lastmod>` : '';
  const urls = [...map].filter(([n, v]) => indexable(v, asnInfo(n), asnTags(n))).map(([n]) => n).sort((a, b) => a - b)
    .map((n) => `<url><loc>${ORIGIN}/asn/${n}</loc>${lastmod}<xhtml:link rel="alternate" hreflang="uk" href="${ORIGIN}/asn/${n}"/><xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/en/asn/${n}"/></url>`
      + `<url><loc>${ORIGIN}/en/asn/${n}</loc>${lastmod}<xhtml:link rel="alternate" hreflang="uk" href="${ORIGIN}/asn/${n}"/><xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/en/asn/${n}"/></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join('')}</urlset>`;
}

/** Request handler: returns true when it answered. */
export function asnPages(req, res) {
  const path = (req.url || '').split('?')[0];
  if (path === '/sitemap-asn.xml') {
    res.writeHead(200, {'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600'});
    res.end(req.method === 'HEAD' ? undefined : asnSitemap());
    return true;
  }
  const m = /^\/(en\/)?asn\/(\d{1,10})\/?$/.exec(path);
  if (!m) return false;
  const n = Number(m[2]);
  const model = Number.isSafeInteger(n) && n > 0 && n < 4294967296 ? asnModel(n) : null;
  if (!model) return false;
  if (m[0].endsWith('/') || m[2] !== String(n)) {
    res.writeHead(308, {Location: `${m[1] ? '/en' : ''}/asn/${n}`});
    res.end();
    return true;
  }
  res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff'});
  res.end(req.method === 'HEAD' ? undefined : renderAsn(model, Boolean(m[1])));
  return true;
}
