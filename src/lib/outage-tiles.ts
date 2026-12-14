import {community,providers,type ServiceReport} from './service-data';
import {kyivDate,type Signals} from './service-signals';

// Local copies of the public domain icons. No visitor request to the favicon provider.
export const brands:Record<string,string>={
  "Дія": "diia.gov.ua",
  "monobank": "monobank.ua",
  "Приват24": "privat24.ua",
  "Київстар": "kyivstar.ua",
  "Vodafone Україна": "vodafone.ua",
  "lifecell": "lifecell.ua",
  "Нова пошта": "novaposhta.ua",
  "Укрпошта": "ukrposhta.ua",
  "Telegram": "telegram.org",
  "YouTube": "youtube.com",
  "Instagram": "instagram.com",
  "Steam": "store.steampowered.com",
  "Discord": "discord.com",
  "Zoom": "zoom.com",
  "Facebook": "facebook.com",
  "WhatsApp": "whatsapp.com",
  "TikTok": "tiktok.com",
  "ChatGPT / OpenAI": "chatgpt.com",
  "Reddit": "reddit.com",
  "GitHub": "github.com",
  "Cloudflare": "cloudflare.com",
  "Dropbox": "dropbox.com",
  "Atlassian": "atlassian.com",
  "DigitalOcean": "digitalocean.com",
  "Google Cloud": "cloud.google.com"
};
const hour=3600000;
export function surge(points:number[]){
 // Compare the last two buckets with the preceding 22, with an absolute floor.
 if(points.length!==24)return false;
 const recent=points[22]+points[23],before=points.slice(0,22).reduce((a,b)=>a+b,0);
 return recent>=5&&recent>3*before/11;
}
export function tileData(name:string,report?:ServiceReport,signals?:Signals,now=Date.now()){
 const official=Object.hasOwn(providers,name);
 const feed=report?.feeds.find(f=>f.name===name);
 const current=(at:number)=>at<=now+120000&&now-at<900000;
 if(report&&feed?.available&&current(report.at)){
   const points=Array<number>(24).fill(0);
   for(const e of feed.events){
     const age=report.at-e.start;
     if(age>=0&&age<24*hour)points[23-Math.floor(age/hour)]++;
   }
   const active=official?feed.events.filter(e=>e.start<=report.at&&e.end===null).length:0;
   const count=points.reduce((a,b)=>a+b,0);
   return {name,official,points,count,active,spike:!official&&surge(points),at:report.at,
     source:official?providers[name as keyof typeof providers]:'Outage.Report',today:false};
 }
 const counters=signals&&current(signals.at)?signals.reports.filter(r=>r.name===name&&r.count!==null):[];
 const row=counters.find(r=>r.source==='down')??counters.find(r=>r.source==='zbiy'&&kyivDate(signals!.at)===kyivDate(now));
 const today=row?.source==='zbiy';
 const points=row?.hourly;
 return {name,official:official&&!row,points,count:row?.count??null,active:0,spike:!!points&&!today&&surge(points),
   at:row?signals?.at:undefined,source:row?(today?'Збій':'Down.com.ua'):undefined,today};
}
export type ServiceTile=ReturnType<typeof tileData>;
export const hasWorldFeed=(name:string)=>Object.hasOwn(community,name)||Object.hasOwn(providers,name);
