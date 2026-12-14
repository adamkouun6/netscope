import {readFile,mkdir,rename,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {androidApps,type AndroidReport,type AppHealth,type ServiceTest} from '../app-health';
import {upstream,upstreamText,shared,once} from './base';

type TestSpec=[string,string,string,string,(v:unknown)=>boolean];
function object(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v)}
const positive=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>0;
export const specs:TestSpec[]=[
 ['monobank','Курси валют','Exchange rates','https://api.monobank.ua/bank/currency',
  v=>Array.isArray(v)&&v.some(r=>r?.currencyCodeA===840&&r.currencyCodeB===980&&positive(r.rateBuy)&&positive(r.rateSell))],
 ['Приват24','Курси ПриватБанку','PrivatBank exchange rates','https://api.privatbank.ua/p24api/pubinfo?json&exchange&coursid=5',
  v=>Array.isArray(v)&&v.some(r=>r?.ccy==='USD'&&r.base_ccy==='UAH'&&positive(Number(r.buy))&&positive(Number(r.sale)))],
 ['Steam','Статистика гравців','Player statistics','https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=730',
  v=>object(v)&&object(v.response)&&v.response.result===1&&Number.isSafeInteger(v.response.player_count)&&Number(v.response.player_count)>=0],
 ['YouTube','Метадані відео','Video metadata','https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DM7lc1UVf-VE&format=json',
  v=>object(v)&&v.type==='video'&&v.provider_name==='YouTube'&&typeof v.title==='string'&&v.title.length>0]
];
const official={
 Discord:['API','Android','iOS','Push Notifications','Voice','Gateway'],
 Zoom:['Zoom Meetings','Zoom Chat','Download Center & Clients','REST API','Chat Messaging: Peer To Peer Messaging, History, Channels, Mobile Push Notifications']
};
export function components(name:keyof typeof official,raw:unknown):ServiceTest[]{
 const source=name==='Discord'?'https://discordstatus.com/':'https://www.zoomstatus.com/';
 const rows=object(raw)&&Array.isArray(raw.components)?raw.components:[];
 return official[name].map(label=>{
   const row=rows.find(r=>r?.name===label&&r.group!==true)??rows.find(r=>r?.name===label);
   const code=row?.status;
   const status=code==='operational'?'ok':code==='degraded_performance'?'degraded':
     code==='partial_outage'||code==='major_outage'?'outage':code==='under_maintenance'?'maintenance':'unknown';
   const title=label.startsWith('Chat Messaging:')?'Chat & mobile push':label;
   return {label:title,english:title,source,status};
 });
}
export function telegram(raw:unknown,since:string):ServiceTest[]{
 const rows=object(raw)&&Array.isArray(raw.result)?raw.result:[];
 return ['UA','PL','DE','US'].map(cc=>{
   const row=rows.find(r=>r?.probe_cc===cc);
   const base={label:'OONI · '+cc,english:'OONI · '+cc,source:'https://explorer.ooni.org/search?test_name=telegram&probe_cc='+cc+'&since='+since,since};
   if(!row||!Number.isSafeInteger(row.ok_count)||!Number.isSafeInteger(row.measurement_count)||row.ok_count<0||row.ok_count>row.measurement_count||!row.measurement_count)return {...base,status:'unknown'};
   return {...base,status:'observations',ok:row.ok_count,total:row.measurement_count};
 });
}
export async function collectHealth(at:number):Promise<AppHealth>{
 const checks:AppHealth['checks']={};
 const since=new Date(at-86400000).toISOString().slice(0,10);
 const until=new Date(at+86400000).toISOString().slice(0,10);
 const read=(url:string)=>upstream<unknown>(url,{},7000,1500000).catch(()=>undefined);
 await Promise.all([
   ...specs.map(async([name,label,english,source,validate])=>{
     const value=await read(source);
     checks[name]=[{label,english,source,status:value===undefined?'unknown':validate(value)?'ok':'invalid'}];
   }),
   ...(['Discord','Zoom'] as const).map(async name=>{
     const url=name==='Discord'?'https://discordstatus.com/':'https://www.zoomstatus.com/';
     checks[name]=components(name,await read(url+'api/v2/components.json'));
   }),
   (async()=>{
     const raw=await read('https://api.ooni.io/api/v1/aggregation?test_name=telegram&axis_x=probe_cc&probe_cc=UA,PL,DE,US&since='+since+'&until='+until);
     checks.Telegram=telegram(raw,since);
   })(),
   (async()=>{
     const source='https://diia.gov.ua/services';
     const html=await upstreamText(source,{},6500,400000).catch(()=>'');
     const items=new Set(html.match(/href="\/services\/[a-z0-9-]+"/g));
     checks['Дія']=[{source,label:'Каталог послуг Дії',english:'Diia service catalog',
       status:!html?'unknown':items.size>=3?'ok':'invalid'}];
   })()
 ]);
 return {at,checks};
}
const key='netscope:function-checks:v1';
const folder=join(process.cwd(),'data','geo-monitor');
const file=join(folder,'functions.json');
async function latest():Promise<AppHealth|undefined>{
 const db=await shared();
 try{
   const raw=db?await db.get(key):await readFile(file,'utf8');
   return raw?JSON.parse(raw):undefined;
 }catch(error){
   if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
 }
}
export function startHealth(){
 async function refresh(){
   let delay=60000;
   try{
     const previous=await latest();
     const at=Date.now();
     if(previous&&previous.at<=at&&at-previous.at<960000)delay=previous.at+960000-at;
     else if(await once('function-checks',900)){
       const result=JSON.stringify(await collectHealth(at));
       const db=await shared();
       if(db)await db.set(key,result,{EX:1200});
       else{
         await mkdir(folder,{recursive:true});
         const temp=file+'.'+randomUUID();
         await writeFile(temp,result);
         await rename(temp,file);
       }
       delay=at+960000-Date.now();
     }
   }catch{console.warn('Service checks unavailable')}
   setTimeout(refresh,Math.max(delay,1000)).unref();
 }
 void refresh();
}
export function publicAndroid(raw:unknown,now=Date.now()):AndroidReport|undefined{
 if(!object(raw)||typeof raw.at!=='number'||!Number.isSafeInteger(raw.at)||raw.at>now||now-raw.at>=1200000||
   typeof raw.version!=='string'||!/^\d{1,2}(?:\.\d{1,2}){0,2}$/.test(raw.version)||!object(raw.apps))return;
 const apps:AndroidReport['apps']={};
 for(const name of Object.keys(androidApps)){
   const state=raw.apps[name];
   if(state!=='opened'&&state!=='search'&&state!=='missing'&&state!=='blocked'&&state!=='unknown')return;
   apps[name]=state;
 }
 return {at:raw.at,version:raw.version,apps};
}
export async function appHealth(){
 const data=await latest()??{at:0,checks:{}};
 try{
   const raw=process.env.NETSCOPE_ANDROID==='1'
     ?await readFile(join(process.cwd(),'data','geo-monitor','android.json'),'utf8')
     :await (await shared())?.get('netscope:android:v1');
   const android=raw&&publicAndroid(JSON.parse(raw));
   if(android)return {...data,android};
 }catch{/* No completed emulator pass. */}
 return data;
}
