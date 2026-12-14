export const providers = {
  'ChatGPT / OpenAI':'status.openai.com', Discord:'discordstatus.com', Reddit:'www.redditstatus.com',
  GitHub:'www.githubstatus.com', Cloudflare:'www.cloudflarestatus.com', Zoom:'www.zoomstatus.com',
  Dropbox:'status.dropbox.com', Atlassian:'status.atlassian.com', DigitalOcean:'status.digitalocean.com',
  'Google Cloud':'status.cloud.google.com',
};
export const community={ Telegram:'telegram',YouTube:'youtube',Instagram:'instagram',Facebook:'facebook',WhatsApp:'whatsapp',TikTok:'tiktok',Steam:'steam' };
export type CommunityName=keyof typeof community;
export const communityNames=Object.keys(community) as CommunityName[];
export type Provider = keyof typeof providers;
export type ServiceEvent = {
  community?:boolean; title:string; url:string; start:number; end:number|null; state:string; areas:string[]; details:string[];
};
export type ServiceFeed = {name:Provider|CommunityName; available:boolean; events:ServiceEvent[]};
export type ServiceReport = {at:number; feeds:ServiceFeed[]};
export const serviceGroups:Record<string,string[]>={
  'Державні та міські послуги':['Дія','Резерв+','Армія+','Київ Цифровий','Електронний кабінет платника','Пенсійний фонд України','ЄДЕБО','Prozorro','Кабінет водія','Helsi'],
  'Покупки та оголошення':['Розетка (ROZETKA)','Prom.ua','OLX Україна','Епіцентр','АЛЛО','COMFY','Фокстрот','EVA','Сільпо','АТБ','Kasta','Hotline.ua','AUTO.RIA','DOM.RIA'],
  'Пошта, доставка і транспорт':['Нова пошта','Укрпошта','Meest Пошта','Укрзалізниця','Uklon','Bolt','Glovo','Liki24','NovaPay'],
  'Банки та платежі':['Приват24','monobank','Ощадбанк','ПУМБ','Sense Bank','А-Банк','Райффайзен Банк','Укрсиббанк','LiqPay','Portmone','EasyPay','WayForPay'],
  'Зв’язок та інтернет':['Київстар','Vodafone Україна','lifecell','Укртелеком','ВОЛЯ','Ланет','Triolan','Датагруп','Київстар ТБ'],
  'Енергетика':['YASNO','ДТЕК','Нафтогаз України','Газмережі'],
  'Медіа, робота та освіта':['MEGOGO','SWEET.TV','Суспільне','УНІАН','Українська правда','УКР.НЕТ','Work.ua','robota.ua','DOU','Мрія','Всеосвіта','На Урок'],
  'Світові сервіси':[...communityNames,...Object.keys(providers),'Netflix','X','Viber'],
};
export const reportServices=Object.values(serviceGroups).flat();
export const cities:Record<string,[number,number]>={
  'Вінниця':[28.47,49.23],'Дніпро':[35.05,48.46],'Донецьк':[37.8,48.02],'Житомир':[28.66,50.25],
  'Запоріжжя':[35.14,47.84],'Івано-Франківськ':[24.71,48.92],'Київ':[30.52,50.45],'Кривий Ріг':[33.39,47.91],
  'Кропивницький':[32.26,48.51],'Луганськ':[39.31,48.57],'Луцьк':[25.33,50.75],'Львів':[24.03,49.84],
  'Маріуполь':[37.55,47.1],'Миколаїв':[31.99,46.98],'Одеса':[30.73,46.48],'Полтава':[34.55,49.59],
  'Рівне':[26.25,50.62],'Севастополь':[33.52,44.6],'Сімферополь':[34.1,44.95],'Суми':[34.8,50.91],
  'Тернопіль':[25.59,49.55],'Ужгород':[22.3,48.62],'Харків':[36.23,49.99],'Херсон':[32.62,46.64],
  'Хмельницький':[26.99,49.42],'Черкаси':[32.06,49.44],'Чернівці':[25.94,48.29],'Чернігів':[31.29,51.5]
};
export const platforms=['Android','iOS','Web'] as const;
export const problems:Record<string,string>={'Запуск':'Launch','Вхід':'Sign-in','Завантаження даних':'Loading data','Платежі':'Payments','Повідомлення':'Messages','Відео або звук':'Video or audio','Сповіщення':'Notifications'};
export type Complaint={city:string;service:string;at:number;platform?:string;problem?:string};
export function complaintDetails(platform:unknown,problem:unknown){
 if(platform!==undefined&&!platforms.some(p=>p===platform))return null;
 if(problem!==undefined&&(typeof problem!=='string'||!Object.hasOwn(problems,problem)))return null;
 return {...(typeof platform==='string'&&{platform}),...(typeof problem==='string'&&{problem})};
}
export function validComplaint(city:unknown,service:unknown):city is string {
  return typeof city==='string'&&Object.hasOwn(cities,city)&&typeof service==='string'&&reportServices.includes(service);
}
export function inWindow(e:ServiceEvent,at:number,days:number) {
  return e.start<=at && (e.end===null || (days>0 && e.end>=at-days*86400000));
}

