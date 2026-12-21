'use client';
import {alternates,localized,setHref} from '@/lib/site';

import {useEffect,useState} from 'react';
import {Activity,ArrowUpRight,BookOpen,Globe2,Radio,Gauge,ShieldCheck,Route,Mail,ChartColumn} from 'lucide-react';
import {restoreLanguage,setLanguage,syncTitle,translate,useTranslator} from './language';
import './graphite.css';
import './handbook.css';

function chapters(en:boolean){
  const t=(uk:string,english:string)=>en?english:uk;
  return [
    {id:'speed',icon:Gauge,path:'/speed',name:t('Швидкість інтернету','Internet speed'),action:t('Виміряти швидкість','Run a speed test'),
      text:[
        t('Завантаження показує, як швидко ви отримуєте дані, наприклад дивитеся відео. Віддача важлива, коли ви надсилаєте файли або вмикаєте камеру на зустрічі.','Download measures how quickly you receive data, such as video. Upload matters when you send files or share your camera in a meeting.'),
        t('NetScope спочатку вимірює час відповіді сервера. Далі браузер отримує тестові дані й окремо надсилає їх. Для кожного напрямку ділимо кількість переданих бітів на час у секундах. Один мегабіт — мільйон бітів.','NetScope first times server responses. Your browser then receives test data and sends data in a separate phase. For each direction we divide bits transferred by elapsed seconds. A megabit is one million bits.'),
        t('Файл на 100 МБ за 8 секунд — це 100 × 8 ÷ 8 = 100 Мбіт/с. Один байт містить 8 бітів, тому програма завантаження покаже близько 12,5 МБ/с.','A 100 MB file in 8 seconds means 100 × 8 ÷ 8 = 100 Mbps. There are 8 bits in a byte, so your download manager may show around 12.5 MB/s.')
      ],method:t('У версії 3.0 за достатньої кількості стабільних вимірів пропускаємо перші 0,75 с завантаження, ділимо решту часу на 20 частин і усереднюємо 16 значень без двох найнижчих та двох найвищих. Для короткого чи нерівномірного тесту беремо середнє за весь етап. Для віддачі враховуємо весь час до підтвердження передачі сервером.','In version 3.0, when samples are sufficient and consistent, we skip the first 0.75 seconds of download, divide the remaining time into 20 intervals and average the middle 16 rates. For short or uneven runs we use the whole phase. Upload includes the time until the server acknowledges the transfer.'),
      tip:t('Призупиніть інші завантаження. Зробіть два виміри на одному сервері, потім змініть сервер. На мобільному тарифі виберіть «Економний» і перегляньте ліміт трафіку.','Pause other downloads. Test twice on the same server, then try another. On mobile data choose Eco and check the data budget.')},
    {id:'latency',icon:Activity,path:'/monitor',name:t('Пінг, джитер і зависання','Ping, jitter and freezes'),action:t('Перевірити стабільність','Monitor stability'),
      text:[t('Пінг у браузері — час від запиту до відповіді сервера. 30 мс — це 0,03 секунди. NetScope бере медіану успішних вимірів. Для 18, 20 і 85 мс це 20 мс.','Browser ping is the time from a request to a server response. 30 ms is 0.03 seconds. NetScope uses the median of successful measurements. For 18, 20 and 85 ms that is 20 ms.'),
      t('Джитер показує, наскільки змінюється затримка між сусідніми відповідями. За великого розкиду звук може уриватися навіть зі швидким інтернетом. Пропущена відповідь у браузері сама по собі не доводить втрату мережевого пакета.','Jitter describes how much delay varies between consecutive responses. Large variations can cause choppy audio even on a fast connection. A missed browser response alone does not prove packet loss.')],
      tip:t('Якщо без навантаження пінг 20 мс, а під час віддачі 250 мс, призупиніть синхронізацію файлів і повторіть дзвінок. Потім порівняйте Wi-Fi з кабелем.','If ping rises from 20 ms to 250 ms during upload, pause file sync and retry the call. Then compare Wi-Fi with Ethernet.')},
    {id:'dns',icon:Globe2,path:'/tools/dns',name:t('DNS і доменні імена','DNS and domain names'),action:t('Переглянути DNS-записи','Look up DNS records'),
      text:[t('DNS допомагає знайти сервер за назвою сайту. Коли ви вводите example.org, браузер перевіряє збережену відповідь або звертається до DNS-сервера, який шукає потрібний запис.','DNS helps find a server by name. When you type example.org, the browser checks for a saved answer or asks a DNS resolver to find the record.'),
      t('A містить адресу IPv4, AAAA — IPv6, CNAME вказує на інше ім’я, NS перелічує сервери, відповідальні за зону. TTL задає, скільки секунд можна зберігати відповідь.','A holds an IPv4 address, AAAA an IPv6 address, CNAME points to another name and NS lists the servers responsible for the zone. TTL sets how many seconds the answer can be cached.')],
      tip:t('Якщо після зміни адреси частина користувачів бачить старий сайт, порівняйте відповіді кількох DNS-серверів. За попереднього TTL 3600 кеш міг зберегти стару адресу до години.','If some visitors see the old site after a change, compare several resolvers. With a previous TTL of 3600, they may have cached the old address for an hour.')},
    {id:'privacy',icon:ShieldCheck,path:'/tools/privacy',name:t('IP, VPN і приватність','IP, VPN and privacy'),action:t('Переглянути видимі дані','See visible information'),
      text:[t('Публічна IP-адреса — адреса, з якої сайт отримує запит. Кілька пристроїв або навіть абонентів можуть мати одну публічну IP. Місто в базі IP іноді відповідає вузлу провайдера.','A public IP is the address a site receives a request from. Several devices or subscribers may share it. The city in an IP database may be the location of an ISP node.'),
      t('VPN направляє трафік через інший сервер. WebRTC допомагає браузеру встановлювати з’єднання для дзвінків. Під час перевірки браузер може показати додаткову адресу. Локальна адреса або ім’я з .local не підтверджує витік публічної IP.','A VPN routes traffic through another server. WebRTC helps browsers set up calls. The test may reveal an additional address. A local address or .local name does not establish a public IP leak.')],
      tip:t('Після підключення VPN оновіть сторінку. Звірте публічну адресу з даними VPN-сервісу. DNS-сервер зазвичай має власну IP-адресу.','Reload after connecting to a VPN. Compare the public IP with your VPN provider’s information. DNS servers usually have their own IP addresses.')},
    {id:'mail',icon:Mail,path:'/lookup',name:t('Пошта й репутація IP','Email and IP reputation'),action:t('Перевірити домен або IP','Check a domain or IP'),
      text:[t('MX показує, куди доставляти пошту домену. Null MX означає, що домен явно не приймає листів. SPF перелічує дозволені джерела відправлення, DKIM дає змогу перевірити підпис, а DMARC визначає політику для листів, які не пройшли перевірку домену відправника.','MX tells mail servers where to deliver messages. Null MX explicitly declines incoming mail. SPF identifies permitted senders, DKIM enables signature verification and DMARC sets a policy for messages that fail sender-domain authentication.'),
      t('DNSBL — списки IP-адрес, які поштові системи можуть враховувати під час фільтрації. Нуль збігів за 10 відповідей із 14 означає, що чотири джерела не дали результату.','DNSBLs list IP addresses that mail filters may consider. Zero matches with 10 of 14 lists checked means four sources returned no result.')],
      tip:t('Якщо лист повернувся, знайдіть код помилки в повідомленні про недоставку. Для перевірки репутації використовуйте IP вихідного поштового сервера.','If a message bounced, check the error code in the delivery report. For reputation checks use the outgoing mail server’s IP.')},
    {id:'outages',icon:Radio,path:'/outages',name:t('Збої та скарги','Outages and reports'),action:t('Переглянути карту збоїв','Open the outage map'),
      text:[t('Офіційний інцидент публікує сам сервіс. Скарги надходять від користувачів. Мережева аномалія показує незвичну зміну доступності. Ці джерела можуть оновлюватися в різний час.','An official incident comes from the service itself. Reports come from users. A network anomaly shows an unusual change in reachability. Sources may update at different times.'),
      t('«0 скарг» означає, що джерело не зафіксувало скарг за вказаний період. «Немає даних» означає, що свіжої відповіді немає.','“0 reports” means the source recorded none for that period. “No data” means no fresh answer was available.')],
      tip:t('Відкрийте інший сайт, а потім перевірте проблемний сервіс через мобільну мережу. Якщо проблема лише в одній мережі, порівняйте DNS і перевірте час останнього оновлення карти.','Open another site, then try the affected service on mobile data. If only one network is affected, compare DNS results and check the map timestamp.')},
    {id:'routes',icon:Route,path:'/calc/subnet',name:t('Маршрути, порти й підмережі','Routes, ports and subnets'),action:t('Відкрити калькулятор підмереж','Open the subnet calculator'),
      text:[t('Маршрут — шлях даних через мережі. Traceroute показує проміжні вузли, які відповіли. Пропуск у середині маршруту можливий навіть тоді, коли кінцевий сервер доступний.','A route is the path data follows through networks. Traceroute shows intermediate nodes that responded. Gaps can appear even when the destination is reachable.'),
      t('Порт допомагає доставити запит потрібній службі. Для HTTPS типовий порт 443. Підмережа об’єднує адреси зі спільним початком. Наприклад, 192.168.1.0/24 охоплює адреси від 192.168.1.0 до 192.168.1.255.','A port directs a request to a service. HTTPS typically uses port 443. A subnet groups addresses with a shared prefix. For example, 192.168.1.0/24 covers 192.168.1.0 through 192.168.1.255.')],
      tip:t('Введіть 192.168.1.42/24 у калькулятор, щоб побачити межі мережі й діапазон адрес пристроїв.','Enter 192.168.1.42/24 in the calculator to see the network boundaries and host range.')},
    {id:'stats',icon:ChartColumn,path:'/stats/ukraine',name:t('Провайдери та статистика','Providers and statistics'),action:t('Переглянути дані України','Explore Ukraine data'),
      text:[t('ASN — номер мережі, яка обмінюється маршрутами з іншими мережами. Її назва може відрізнятися від бренду вашого провайдера.','An ASN identifies a network that exchanges routes with other networks. Its name may differ from your ISP’s brand.'),
      t('Статистика регіону узагальнює вимірювання різних абонентів, тарифів і пристроїв. Результат окремого підключення залежить також від Wi-Fi та обраного сервера.','Regional figures combine tests from different subscribers, plans and devices. An individual result also depends on Wi-Fi and server selection.')],
      tip:t('Порівнюйте дані за однаковий період і типом доступу. Перевірте розмір вибірки та джерело перед вибором провайдера.','Compare the same period and access type. Check the sample size and source before choosing an ISP.')}
  ];
}

export function Handbook({about=false}:{about?:boolean}){
  const en=useTranslator()===translate;
  const t=(uk:string,english:string)=>en?english:uk;
  const guide=t('Мережевий посібник','Network guide');
  const aboutTitle=t('Про нас','About us');
  const title=about?aboutTitle:guide;
  const topics=chapters(en);
  const [speed,setSpeed]=useState(100);
  useEffect(()=>{
    restoreLanguage();
    window.addEventListener('popstate',restoreLanguage);
    return ()=>window.removeEventListener('popstate',restoreLanguage);
  },[]);
  useEffect(()=>{
    const {canonical}=alternates(about?'/about':'/guide',en);
    setHref('link[rel="canonical"]',canonical);
    document.querySelector('meta[property="og:url"]')?.setAttribute('content',canonical);
  },[about,en]);
  useEffect(()=>syncTitle(title+' · NetScope'),[title]);
  return <div className="reader">
    <a href="#start" className="skip-link">{t('Перейти до вмісту','Skip to content')}</a>
    <header><a className="brand" href={localized('/',en)}><span className="brand-icon"><Activity size={22}/></span>NetScope</a>
      <a href={localized(about?'/guide':'/about',en)}>{about?guide:aboutTitle}</a>
      <a className="button" href={localized(about?'/about':'/guide',!en)} lang={en?'uk':'en'}>{en?'UA':'EN'}</a>
    </header>
    <main id="start">
      <h1>{title}</h1>
      {about?<article className="story">
        <p className="intro">{t('За NetScope стоїть одна людина. Я створюю й розвиваю цей проєкт за допомогою штучного інтелекту.','One person is behind NetScope. I build and maintain this project with help from artificial intelligence.')}</p>
        <h2>{t('Навіщо я створив NetScope','Why I built NetScope')}</h2>
        <p>{t('Відеодзвінок зависає, хоча спідтест показує високу швидкість. Причина може бути в затримці під навантаженням, Wi-Fi або самому сервісі. Я зібрав перевірки в одному місці, щоб ви могли крок за кроком з’ясувати, що відбувається з вашим інтернетом.','A video call freezes even though the speed test looks great. The cause could be delay under load, Wi-Fi or the service itself. I brought these checks together so you can work out what is happening to your connection, one step at a time.')}</p>
        <h2>{t('Як ми працюємо разом','How we work together')}</h2>
        <p>{t('Я визначаю, які задачі розв’язувати, і вирішую, які зміни публікувати. ШІ допомагає писати код, знаходити помилки, готувати тести й пояснювати складні терміни простою мовою. За рішення щодо проєкту відповідаю я.','I choose the problems to work on and decide what to release. AI helps me write code, spot bugs, prepare tests and explain technical terms in plain language. I am responsible for the project’s decisions.')}</p>
        <h2>{t('Що вдосконалюємо','What we’re improving')}</h2>
        <p>{t('Розвиваємо NetScope так швидко, як можемо. Уточнюємо методику вимірювань, спрощуємо інтерфейс на телефоні й додаємо пояснення до результатів. Наприклад, тепер видно, скільки баз репутації відповіли на запит і скільки були недоступні.','We’re developing NetScope as quickly as we can. We refine measurements, simplify the mobile interface and explain results. For example, you can now see how many reputation lists responded and how many were unavailable.')}</p>
        <p>{t('Один тест показує стан конкретного з’єднання в конкретний момент. У посібнику пояснюємо, що варто перевірити ще, перш ніж робити висновки.','A single test describes one connection at one moment. Our guide explains what else to check before drawing conclusions.')}</p>
        <h2>{t('Що змінилося','Release notes')}</h2>
        <p>{t('3.2 · Англійські адреси, окремий облік проб сервера та пояснення результатів. 3.1 · Оновлена головна, експрес-тест і звіти без IP за замовчуванням. 3.0 · Адаптивний вибір потоків.','3.2 · English URLs, separate probe usage and result explanations. 3.1 · New home, quick test and reports with IP hidden by default. 3.0 · Adaptive streams.')}</p>
        <p><a href={localized('/privacy',en)+'#contact'}>{t('Зв’язатися з автором','Contact the developer')}</a></p>
        <a className="button primary" href={localized('/guide',en)}><BookOpen size={18}/>{guide}</a>
      </article>:<>
        <p className="intro">{t('Виберіть тему, прочитайте приклад і перейдіть до перевірки. Якщо відео зависає за високої швидкості, почніть із пінгу та джитера.','Choose a topic, read the example and try the tool. If video freezes despite high speeds, start with ping and jitter.')}</p>
        <nav aria-label={guide}>{topics.map(({id,name,icon:Icon})=><a key={id} href={'#'+id}><Icon size={19}/>{name}</a>)}</nav>
        {topics.map(({id,name,text,method,tip,action,path,icon:Icon})=><article id={id} key={id}>
          <h2><Icon aria-hidden="true"/>{name}</h2>
          {text.map((paragraph,i)=><p key={i}>{paragraph}</p>)}
          {id==='speed'&&<div className="conversion">
            <label htmlFor="mbps">{t('Скільки даних можна отримати за секунду?','How much data can you receive in one second?')}</label>
            <output htmlFor="mbps">{speed} {t('Мбіт/с','Mbps')} ≈ {(speed/8).toLocaleString(en?'en-US':'uk-UA')} {t('МБ/с','MB/s')}</output>
            <input id="mbps" type="range" min="10" max="1000" step="10" value={speed} onChange={e=>setSpeed(Number(e.target.value))}/>
            <small>{t('Теоретична межа. Реальна швидкість залежить також від сервера й умов з’єднання.','Theoretical limit. Actual rates also depend on the server and connection conditions.')}</small>
          </div>}
          {method&&<details><summary>{t('Як NetScope 3.2 рахує результат','How NetScope 3.2 calculates the result')}</summary><p>{method}</p></details>}
          <aside><strong>{t('Що спробувати','Try this')}</strong> {tip}</aside>
          <div className="reader-links"><a href={localized(path,en)}>{action} <ArrowUpRight size={16}/></a><a href="#start">{t('До змісту ↑','Contents ↑')}</a></div>
        </article>)}
      </>}
    </main>
    <footer><a href={localized('/',en)}>← NetScope</a><a href={localized(about?'/guide':'/about',en)}>{about?guide:aboutTitle}</a><a href={en?'/en/privacy':'/privacy'}>{t('Приватність','Privacy')}</a></footer>
  </div>;
}
