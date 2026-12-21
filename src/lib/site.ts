export const origin='https://netscope.org.uk';
export const pages:Record<string,[string,string]>={
 overview:['Мій IP, провайдер і мережа','Дізнайтеся свою публічну IP-адресу, провайдера, ASN і приблизне місцезнаходження. Перевірте швидкість та стан з’єднання.'],
 speed:['Тест швидкості інтернету','Виміряйте швидкість завантаження й віддачі, пінг і джитер. Порівняйте вузли за швидкістю та затримкою.'],
 lookup:['Перевірка IP-адреси та домену','Перегляньте DNS, реєстраційні дані домену, сертифікат HTTPS та відомості про хостинг.'],
 outages:['Карта збоїв інтернету та сервісів','Перевірте стан онлайн-сервісів і мереж в Україні. Порівняйте офіційні інциденти, мережеві аномалії та повідомлення користувачів.'],
 monitor:['Перевірка стабільності інтернету','Відстежуйте затримку HTTPS, пропуски відповідей і зміни якості підключення протягом сеансу.'],
 'tools/dns':['Перевірка DNS-записів','Порівняйте відповіді DNS-серверів і перевірте, як поширилися зміни домену.'],
 'tools/privacy':['Перевірка WebRTC і DNS','Перевірте, які мережеві адреси доступні браузеру та які DNS-дані він показує.'],
 'tools/ping':['Ping і Traceroute','Перегляньте доступні перевірки затримки та маршруту до налаштованих вузлів.'],
 'tools/ports':['Перевірка портів','Відомості про доступність перевірок TCP на налаштованих вузлах NetScope.'],
 'calc/subnet':['Калькулятор IP-підмереж','Розрахуйте адресу мережі, маску та діапазон адрес за префіксом CIDR.'],
 'calc/mac':['Виробник за MAC-адресою','Знайдіть виробника мережевого обладнання за префіксом MAC-адреси.'],
 'calc/reference':['Довідник мережевих портів','Знайдіть поширені служби й протоколи за номером порту.'],
 'analytics/ukraine':['Швидкість інтернету в Україні','Порівняйте мобільний і фіксований інтернет за містами й областями на основі Ookla Open Data.'],
 'analytics/providers':['Провайдери України','Перегляньте рейтинги інтернет-провайдерів, періоди вимірювань та джерела даних.'],
 'analytics/compare':['Порівняння швидкості інтернету','Зіставте свій спідтест із показниками міста, області й України.'],
 'analytics/global':['Світовий рейтинг швидкості інтернету','Порівняйте країни за швидкістю з’єднання та затримкою.'],
 'analytics/atlas':['Атлас інтернету','Статистика розподілу IPv4, IPv6 та автономних систем за країнами.'],
 'analytics/asn':['Автономні системи України','Дані про українські ASN, організації та видимість у BGP.'],
 'analytics/zones':['Доменні зони світу','Перегляньте типи й адміністраторів доменних зон верхнього рівня за даними IANA.'],
 'analytics/content_management':['Популярність CMS','Частки систем керування контентом серед сайтів у вибірці W3Techs.'],
 'analytics/email_server':['Поштові сервіси','Статистика використання поштових сервісів за даними W3Techs.'],
 'analytics/dns_server':['DNS-провайдери','Порівняйте частки DNS-провайдерів у вибірці W3Techs.'],
 'analytics/web_hosting':['Рейтинг хостингів','Перегляньте популярність хостингів за даними W3Techs.']
};
export function pathFor(key:string){
 if(key==='overview')return '/';
 return Object.hasOwn(pages,key)?'/'+key.replace(/^analytics\//,'stats/'):'#'+key;
}
export function localized(path:string,en:boolean){
 if(!path.startsWith('/'))return path;
 const base=path.replace(/^\/en(?=\/|$)/,'')||'/';
 return en?'/en'+(base==='/'?'':base):base;
}
export function alternates(path:string,en=false){
 // x-default: Ukrainian is the primary audience and the unprefixed URL.
 const languages={uk:origin+localized(path,false),en:origin+localized(path,true),'x-default':origin+localized(path,false)};
 return {canonical:en?languages.en:languages.uk,languages}
}
// Next prints the root URL without its trailing slash. Leave an equivalent href alone:
// React 19 re-inserts a head <link> whose href was changed, duplicating canonical/hreflang.
export function setHref(selector:string,url:string){
 const link=document.querySelector<HTMLLinkElement>(selector);
 if(link&&link.href!==new URL(url).href)link.setAttribute('href',url);
}
export function routeKey(path:string){
 path=localized(path,false);
 return Object.keys(pages).find(key=>pathFor(key)===path);
}
export function pageMetadata(path:string,label:string,description:string,en=false,robots?:{index:boolean}){
 const title=label+' · NetScope';
 const alt=alternates(path,en);
 return {
  title,
  description,
  robots,
  alternates:alt,
  openGraph:{
   title,
   description,
   url:alt.canonical,
   siteName:'NetScope',
   locale:en?'en_US':'uk_UA',
   type:'website' as const,
   images:[{url:origin+'/social.png',width:1200,height:630,alt:'NetScope — IP, DNS, Speed Test, Status'}]
  },
  twitter:{card:'summary_large_image' as const,title,description,images:[origin+'/social.png']}
 };
}
export function metadataFor(key:string){
 const [label,description]=pages[key];
 return pageMetadata(pathFor(key),label,description,false,['tools/ports','tools/ping'].includes(key)?{index:false}:undefined);
}
