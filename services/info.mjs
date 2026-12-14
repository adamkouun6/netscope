const pages={
privacy:[
 ['Приватність','Privacy'],
 ['Що бачить сервер','What the server sees'],
 ['Під час відкриття сайту сервер отримує IP-адресу та HTTP-заголовки. Вони потрібні для визначення мережі, приблизної локації й обмеження частоти запитів. Якщо увімкнено зовнішню геолокацію, IP також отримує її постачальник.','When you open the site, the server receives your IP address and HTTP headers to identify your network, estimate location and limit request frequency. If external geolocation is enabled, its provider also receives the IP.'],
 ['Дані у браузері','Browser storage'],
 ['Налаштування, обране, історія швидкості та серії калібрування зберігаються у браузері. Щоб видалити їх разом, очистьте дані цього сайту у браузері. Завантажені CSV залишаться на пристрої.','Preferences, favorites, speed history and calibration runs are saved in your browser. Clear site data to remove them together. Downloaded CSV files remain on your device.'],
 ['Зовнішні сервіси й добровільні внески','External services and voluntary contributions'],
 ['Після надсилання скарги місто, сервіс, година, вибрана платформа та тип проблеми доступні публічно протягом 24 годин. Платформу і тип проблеми можна пропустити.','Submitted reports publicly show city, service, hour, optional platform and issue for 24 hours.'],
 ['Зовнішні вузли бачать вашу IP-адресу. Автовибір може звернутися до кількох вузлів. Діагностичні запити можуть передавати введені домени чи адреси стороннім джерелам. За вашою згодою рейтинг отримує швидкість, тип підключення, місто та дані провайдера на строк до 30 днів. Локальні заявки операторів містять контактну адресу.','External nodes see your IP address. Auto-selection can contact multiple nodes. Diagnostics may send submitted domains or addresses to external sources. With consent, the ranking uses speed, connection type, city and provider data for up to 30 days. Local operator applications include a contact address.']
],
terms:[
 ['Умови використання','Terms of use'],
 ['Вимірювання','Measurements'],
 ['Запускайте перевірки лише для з’єднань і ресурсів, які маєте право перевіряти. Не створюйте надмірного навантаження. Адаптивний тест і Gigabit Pro можуть передати до 2,5 ГіБ корисних даних за запуск плюс службовий трафік. Перед запуском перевірте свій тариф.','Only test connections and resources you have permission to check. Avoid excessive load. Adaptive and Gigabit Pro tests may transfer up to 2.5 GiB of payload per run plus overhead. Check your data plan first.'],
 ['Як читати результати','Interpreting results'],
 ['На швидкість впливають браузер, пристрій, вузол та маршрут. Локальна симуляція залишається на одному пристрої. Геолокація є приблизною. Повідомлення користувачів про збої потребують підтвердження.','Your browser, device, node and route affect results. Local simulations stay on one device. Geolocation is approximate. User outage reports require confirmation.'],
 ['Звіти','Reports'],
 ['Перевіряйте діагностичні звіти перед поширенням. Видаліть персональні дані, які не хочете розкривати.','Review diagnostic reports before sharing. Remove personal data you do not wish to disclose.']
]};
export function info(req,res){
 if(!/^\/(privacy|terms)(\?|$)/.test(req.url))return false;
 const url=new URL(req.url,'http://localhost');
 const en=url.searchParams.get('lang')==='en';
 let rows=pages[url.pathname.slice(1)];
 const canonical='https://netscope.org.uk'+url.pathname;
 const about=url.pathname==='/privacy'
   ?(en?'How NetScope handles network data and browser storage.':'Як NetScope обробляє мережеві дані та що зберігається в браузері.')
   :(en?'Guidelines for measuring and sharing connection results.':'Як проводити вимірювання та ділитися результатами перевірок NetScope.');
 const title=rows[0][+en];
 const contact=process.env.OPERATOR_EMAIL;
 const email=/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]+$/.test(contact||'')?contact:null;
 if(url.pathname==='/privacy'&&process.env.PUBLIC_ORIGIN==='https://netscope.org.uk'&&process.env.NET_SCOPE_MODE==='public'){
   rows=rows.concat([
     ['Швидкодія сторінок','Page performance'],
     ['Cloudflare Web Analytics отримує з браузера адресу сторінки та показники її завантаження й відображення. Це допомагає виявляти повільні сторінки.','Cloudflare Web Analytics receives the page URL and loading and rendering metrics from your browser to help identify slow pages.']
   ]);
 }
 const body=rows.map((row,i)=>{
  const tag=i===0?'h1':i%2?'h2':'p';
  return '<'+tag+'>'+row[+en]+'</'+tag+'>';
 }).join('');
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(`<!doctype html><html lang="${en?'en':'uk'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · NetScope</title>
 <meta name="description" content="${about}"><link rel="canonical" href="${canonical}${en?'?lang=en':''}">
 <link rel="alternate" hreflang="uk" href="${canonical}"><link rel="alternate" hreflang="en" href="${canonical}?lang=en">
 <meta property="og:title" content="${title} · NetScope"><meta property="og:description" content="${about}">
 <meta property="og:image" content="https://netscope.org.uk/social.png">
 <style>:root{color-scheme:light dark;--bg:#e6ebf2;--fg:#243451;--link:#1556b6;--shade:#c7d1de;--light:#fff}@media(prefers-color-scheme:dark){:root{--bg:#13171e;--fg:#e2eaff;--link:#86bdff;--shade:#060b13;--light:#252e38}}body{margin:5vh auto;padding:0 5vw;max-width:740px;background:var(--bg);color:var(--fg);font:17px/1.6 system-ui}nav{display:flex;justify-content:space-between}main{margin:2rem 0;padding:clamp(18px,4vw,42px);border-radius:24px;box-shadow:8px 8px 20px var(--shade),-8px -8px 20px var(--light)}a{color:var(--link)}h1{font-size:1.7rem;margin:0}h2{font-size:1.15rem;margin:1.4rem 0 .3rem}p{margin:0}</style>
 <nav><a href="/">← NetScope</a><a href="?lang=${en?'uk':'en'}">${en?'Українська':'English'}</a></nav>
 <main>${body}<h2>${en?'Contact and abuse reports':'Контакт і повідомлення про зловживання'}</h2>${email?'<a href="mailto:'+email+'">'+email+'</a>':en?'Operator contact has not been configured.':'Контакт оператора ще не налаштовано.'}</main></html>`);
 return true;
}
