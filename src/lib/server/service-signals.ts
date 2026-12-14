import {catalog,kyivDate,sources,type Signals,type ProbeSummary} from '../service-signals';
import {upstream,upstreamText} from './base';
import {aggregate} from './aggregate-cache';
import {actions,type Issues} from '../app-health';

export function issueCounts(html:string){
 const counts:Record<string,number>={};
 for(const item of html.matchAll(/<li class="problem-item">([\s\S]*?)<\/li>/g)){
   const label=item[1].match(/class="problem-name">([^<]{1,90})<\//)?.[1].trim();
   const value=item[1].match(/class="problem-count">(\d+)<\//)?.[1];
   if(label&&Object.hasOwn(actions,label)&&value!==undefined&&Number.isSafeInteger(Number(value))){
     const clean=label==='avtoryzuvatysya'?'Авторизація':label;
     counts[clean]=(counts[clean]??0)+Number(value);
   }
 }
 return counts;
}

function integer(n:unknown):number{
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0)throw Error('Invalid count');
 return n;
}
export function downCount(html:string,slug:string,at:number){
 const count=html.match(/data-report-count="(\d+)"/);
 const date=html.match(/Оновлено о (\d{2})\.(\d{2})\.(\d{4}) [oо] (\d{2}):(\d{2})/);
 if(!count||!date||!html.includes('href="'+sources.down+slug+'"')||!html.includes('Повідомлення (24 год)'))throw Error('Invalid Down page');
 // The displayed source clock currently follows Central European time.
 const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',dateStyle:'short',timeStyle:'short'}).format(at);
 const stamp=date[3]+'-'+date[2]+'-'+date[1]+'T'+date[4]+':'+date[5]+'Z';
 const age=Date.parse(clock.replace(' ','T')+'Z')-Date.parse(stamp);
 if(!Number.isFinite(age)||age< -120000||age>3600000)throw Error('Old counter');
 return integer(Number(count[1]));
}

// Only accept a complete series reconciled with the independently parsed total.
export function downHours(html:string,count:number):number[]|undefined{
 try{
   const raw=html.match(/data-trend-ranges='([^']+)'/)?.[1];
   if(!raw)return;
   const day=JSON.parse(raw)['24'];
   if(day?.hours!==24||!Array.isArray(day.bars)||day.bars.length!==24)return;
   const values:number[]=day.bars.map((b:{count:number})=>integer(b.count));
   if(values.reduce((a,b)=>a+b,0)===count)return values;
 }catch{ /* Still use the verified counter. */ }
}
export function zbiyCount(html:string,at:number,hours?:number[]){
 const series=html.replaceAll('&quot;','"').match(/"reportPoints":(\[[^\]]*\])/);
 if(!series)throw Error('No daily series');
 const rows=JSON.parse(series[1]);
 if(!Array.isArray(rows)||rows.length<23||rows.length>25)throw Error('Incomplete day');
 const day=kyivDate(at);
 let sum=0,last=0;
 for(const row of rows){
   const t=Date.parse(row.x);
   if(!Number.isFinite(t)||kyivDate(t)!==day||t%3600000||last&&t-last!==3600000)throw Error('Invalid interval');
   if(t<=at){const value=integer(row.y);sum+=value;hours?.push(value)}
   last=t;
 }
 if(kyivDate(Date.parse(rows[0].x)-1)===day||kyivDate(last+3600000)===day)throw Error('Incomplete day');
 return integer(sum);
}

const domains=Object.values(catalog).map(site=>site.host);
export function parseProbes(raw:{result:Record<string,unknown>[]}){
 const probes:Record<string,ProbeSummary[]>={};
 if(!Array.isArray(raw.result))throw Error('No OONI results');
 for(const row of raw.result){
   const {domain,probe_cc:cc}=row;
   if(typeof domain!=='string'||!domains.includes(domain)||typeof cc!=='string'||!/^[A-Z]{2}$/.test(cc))continue;
   const total=integer(row.measurement_count),ok=integer(row.ok_count),failed=integer(row.failure_count);
   const anomalies=integer(row.anomaly_count)+integer(row.confirmed_count);
   if(!total||ok+failed+anomalies>total)continue;
   (probes[domain]??=[]).push({cc,ok,total,anomalies,failed});
 }
 for(const rows of Object.values(probes))rows.sort((a,b)=>Number(b.cc==='UA')-Number(a.cc==='UA')||b.total-a.total);
 return probes;
}

export async function readSignals(at:number):Promise<Signals>{
 const since=new Date(at-86400000).toISOString().slice(0,10);
 const until=new Date(at+86400000).toISOString().slice(0,10);
 const params=new URLSearchParams({test_name:'web_connectivity',axis_x:'probe_cc',axis_y:'domain',domain:domains.join(','),since,until});
 const geo=upstream<Parameters<typeof parseProbes>[0]>('https://api.ooni.io/api/v1/aggregation?'+params,{},8000,600000).then(parseProbes).catch(()=>null);
 const reports:Signals['reports']=[];
 const issues:Record<string,Issues>={};
 const appPages:Record<string,string>={'Нова пошта':'nova-poshta-app',Telegram:'telegram',YouTube:'youtube',Steam:'steam',Instagram:'instagram',Zoom:'zoom',Discord:'discord'};
 const queue=Object.entries(catalog).flatMap(([name,site])=>
   (['down','zbiy'] as const).flatMap(source=>{
     const slug=site[source];
     return slug?[{name,source,slug}]:[];
   }));
 // Two simultaneous requests per publisher, with a total time budget.
 for(const [name,slug] of Object.entries(appPages))queue.push({name,source:'down',slug});
 const deadline=Date.now()+9000;
 async function worker(source:keyof typeof sources){
   for(;;){
     const i=queue.findIndex(row=>row.source===source);
     if(i<0)return;
     const [{slug,name}]=queue.splice(i,1);
     let count=null,hourly:number[]|undefined;
     try{
       const remaining=deadline-Date.now();
       if(remaining>0){
         const html=await upstreamText(sources[source]+slug,{},Math.min(remaining,4000),500000);
         if(source==='down'){
           count=downCount(html,slug,at);
           hourly=downHours(html,count);
         }else{
           hourly=[];
           count=zbiyCount(html,at,hourly);
         }
         if(source==='down'&&(!appPages[name]||appPages[name]===slug)){
           const counts=issueCounts(html);
           if(Object.keys(counts).length)issues[name]={slug,counts};
         }
       }
     }catch{ /* Missing, stale or changed data is not a zero. */ }
     if(source!=='down'||appPages[name]!==slug)reports.push({name,source,count,hourly:count===null?undefined:hourly});
   }
 }
 await Promise.all([worker('down'),worker('down'),worker('zbiy'),worker('zbiy')]);
 return {at,since,reports,issues,probes:await geo};
}

export function serviceSignals(){
 return aggregate('service-signals:v3:'+kyivDate(Date.now()),600,()=>readSignals(Date.now()));
}
