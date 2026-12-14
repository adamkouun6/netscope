const pages = {
  privacy: {
    title: ['Приватність', 'Privacy'],
    sections: [
      {
        heading: ['Що бачить сервер', 'What the server sees'],
        body: [
          ['Під час відкриття сайту сервер отримує IP-адресу та HTTP-заголовки. Вони потрібні для визначення мережі, приблизної локації й обмеження частоти запитів. Якщо увімкнено зовнішню геолокацію, IP також отримує її постачальник.', 'When you open the site, the server receives your IP address and HTTP headers to identify your network, estimate location and limit request frequency. If external geolocation is enabled, its provider also receives the IP.'],
        ],
      },
      {
        heading: ['Дані у браузері', 'Browser storage'],
        body: [
          ['Налаштування, обране, історія швидкості та серії калібрування зберігаються у браузері. Щоб видалити їх разом, очистьте дані цього сайту у браузері. Завантажені CSV залишаться на пристрої.', 'Preferences, favorites, speed history and calibration runs are saved in your browser. Clear site data to remove them together. Downloaded CSV files remain on your device.'],
        ],
      },
      {
        heading: ['Зовнішні сервіси й добровільні внески', 'External services and voluntary contributions'],
        body: [
          ['Після надсилання скарги місто, сервіс, година, вибрана платформа та тип проблеми доступні публічно протягом 24 годин. Платформу і тип проблеми можна пропустити.', 'Submitted reports publicly show city, service, hour, optional platform and issue for 24 hours.'],
          ['Зовнішні вузли бачать вашу IP-адресу. Автовибір може звернутися до кількох вузлів. Діагностичні запити можуть передавати введені домени чи адреси стороннім джерелам. За вашою згодою рейтинг отримує швидкість, тип підключення, місто та дані провайдера на строк до 30 днів. Локальні заявки операторів містять контактну адресу.', 'External nodes see your IP address. Auto-selection can contact multiple nodes. Diagnostics may send submitted domains or addresses to external sources. With consent, the ranking uses speed, connection type, city and provider data for up to 30 days. Local operator applications include a contact address.'],
        ],
      },
    ],
  },
  terms: {
    title: ['Умови використання', 'Terms of use'],
    sections: [
      {
        heading: ['Вимірювання', 'Measurements'],
        body: [
          ['Запускайте перевірки лише для з’єднань і ресурсів, які маєте право перевіряти. Не створюйте надмірного навантаження. Адаптивний тест і Gigabit Pro можуть передати до 2,5 ГіБ корисних даних за запуск плюс службовий трафік. Перед запуском перевірте свій тариф.', 'Only test connections and resources you have permission to check. Avoid excessive load. Adaptive and Gigabit Pro tests may transfer up to 2.5 GiB of payload per run plus overhead. Check your data plan first.'],
        ],
      },
      {
        heading: ['Як читати результати', 'Interpreting results'],
        body: [
          ['На швидкість впливають браузер, пристрій, вузол та маршрут. Локальна симуляція залишається на одному пристрої. Геолокація є приблизною. Повідомлення користувачів про збої потребують підтвердження.', 'Your browser, device, node and route affect results. Local simulations stay on one device. Geolocation is approximate. User outage reports require confirmation.'],
        ],
      },
      {
        heading: ['Звіти', 'Reports'],
        body: [
          ['Перевіряйте діагностичні звіти перед поширенням. Видаліть персональні дані, які не хочете розкривати.', 'Review diagnostic reports before sharing. Remove personal data you do not wish to disclose.'],
        ],
      },
    ],
  },
};

export function info(req, res) {
  if (!/^\/(privacy|terms)(\?|$)/.test(req.url)) return false;
  const url = new URL(req.url, 'http://localhost');
  const en = url.searchParams.get('lang') === 'en';
  const key = url.pathname.slice(1);
  const page = pages[key];
  const canonical = 'https://netscope.org.uk' + url.pathname;
  const about = url.pathname === '/privacy'
    ? (en ? 'How NetScope handles network data and browser storage.' : 'Як NetScope обробляє мережеві дані та що зберігається в браузері.')
    : (en ? 'Guidelines for measuring and sharing connection results.' : 'Як проводити вимірювання та ділитися результатами перевірок NetScope.');
  const title = page.title[+en];
  const contact = process.env.OPERATOR_EMAIL;
  const email = /^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]+$/.test(contact || '') ? contact : null;
  const sections = [...page.sections];
  if (url.pathname === '/privacy' && process.env.PUBLIC_ORIGIN === 'https://netscope.org.uk' && process.env.NET_SCOPE_MODE === 'public') {
    sections.push({
      heading: ['Швидкодія сторінок', 'Page performance'],
      body: [
        ['Cloudflare Web Analytics отримує з браузера адресу сторінки та показники її завантаження й відображення. Це допомагає виявляти повільні сторінки.', 'Cloudflare Web Analytics receives the page URL and loading and rendering metrics from your browser to help identify slow pages.'],
      ],
    });
  }
  const body = `<h1>${title}</h1>` + sections.map((sec) =>
    `<h2>${sec.heading[+en]}</h2>` + sec.body.map((p) => `<p>${p[+en]}</p>`).join('')
  ).join('');

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(`<!doctype html><html lang="${en ? 'en' : 'uk'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · NetScope</title>
<meta name="description" content="${about}"><link rel="canonical" href="${canonical}${en ? '?lang=en' : ''}">
<link rel="alternate" hreflang="uk" href="${canonical}"><link rel="alternate" hreflang="en" href="${canonical}?lang=en">
<meta property="og:title" content="${title} · NetScope"><meta property="og:description" content="${about}">
<meta property="og:image" content="https://netscope.org.uk/social.png">
<style>
:root{color-scheme:light dark;--bg:#eff4f1;--surface:#f9fcfa;--border:#ccdcd2;--fg:#162c22;--muted:#50655a;--accent:#006d3d;--accent-deep:#d3f4df;--shadow:0 8px 28px #1639230a}
@media(prefers-color-scheme:dark){:root{--bg:#050505;--surface:#15181c;--border:#ffffff18;--fg:#f4f7f5;--muted:#a9b3ae;--accent:#5aef97;--accent-deep:#42e8861c;--shadow:0 12px 40px #00000044}}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;background:var(--bg);color:var(--fg);font:16px/1.65 Inter,"Segoe UI",system-ui,sans-serif}
header{border-bottom:1px solid var(--border);background:var(--surface)}
.bar{max-width:860px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:750;font-size:1.15rem;letter-spacing:-.03em;color:var(--fg);text-decoration:none}
.brand i{display:grid;place-items:center;width:32px;height:32px;border-radius:10px;background:var(--accent-deep);color:var(--accent);font-style:normal;font-weight:800}
.brand span{color:var(--accent)}
.links{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.links a{padding:7px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--fg);text-decoration:none;font-size:.86rem;font-weight:600;transition:border-color .18s,color .18s,background .18s}
.links a:hover{border-color:var(--accent);color:var(--accent);background:var(--accent-deep)}
main{max-width:860px;margin:28px auto 48px;padding:clamp(20px,4vw,40px);border-radius:22px;border:1px solid var(--border);background:var(--surface);box-shadow:var(--shadow)}
h1{font-size:clamp(1.6rem,3.5vw,2.1rem);letter-spacing:-.04em;margin:0 0 8px}
h2{font-size:1.1rem;letter-spacing:-.02em;margin:1.5rem 0 .4rem;color:var(--fg)}
p{margin:0 0 .8rem;color:var(--muted)}
a.mail{color:var(--accent);font-weight:600;text-decoration:none}
a.mail:hover{text-decoration:underline}
.foot{max-width:860px;margin:0 auto 32px;padding:0 20px;display:flex;gap:16px;flex-wrap:wrap;font-size:.85rem;color:var(--muted)}
.foot a{color:var(--muted);text-decoration:none}
.foot a:hover{color:var(--accent)}
@media(max-width:600px){main{margin:16px 12px 32px}}
</style>
<header><div class="bar"><a class="brand" href="/"><i>N</i>Net<span>Scope</span></a><nav class="links" aria-label="${en ? 'Navigation' : 'Навігація'}"><a href="/">${en ? 'My IP' : 'Мій IP'}</a><a href="/speed">${en ? 'Speed test' : 'Спідтест'}</a><a href="/outages">${en ? 'Outages' : 'Збої'}</a><a href="?lang=${en ? 'uk' : 'en'}">${en ? 'UA' : 'EN'}</a></nav></div></header>
<main>${body}<h2>${en ? 'Contact and abuse reports' : 'Контакт і повідомлення про зловживання'}</h2><p>${email ? '<a class="mail" href="mailto:' + email + '">' + email + '</a>' : en ? 'Operator contact has not been configured.' : 'Контакт оператора ще не налаштовано.'}</p></main>
<footer class="foot"><a href="/privacy${en ? '?lang=en' : ''}">${en ? 'Privacy' : 'Приватність'}</a><a href="/terms${en ? '?lang=en' : ''}">${en ? 'Terms of use' : 'Умови використання'}</a><a href="/about">${en ? 'About us' : 'Про нас'}</a><a href="/guide">${en ? 'Network guide' : 'Посібник'}</a></footer></html>`);
  return true;
}
