import fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reports,python} from './reports.mjs';
import {merge} from './merge.mjs';

const dir='public/analytics';
const read=async key=>JSON.parse(await fs.readFile(join(dir,key+'.json'),'utf8'));
async function publish(key,data){
 const dest=join(dir,key+'.json');
 const temp=dest+'.'+process.pid+'.tmp';
 await fs.writeFile(temp,JSON.stringify(data));
 await fs.rename(temp,dest);
}
const url=(m,y,q)=>'https://ookla-open-data.s3.amazonaws.com/parquet/performance/type='+m+'/year='+y+'/quarter='+q+'/'+y+'-0'+(q*3-2)+'-01_performance_'+m+'_tiles.parquet';
async function refreshSpeed(){
 const data=await read('speed');
 const [y,q]=data.period.split('-Q').map(Number);
 const year=q===4?y+1:y, next=q%4+1;
 const period=year+'-Q'+next;
 const modes=['fixed','mobile'];
 for(const m of modes){
   const res=await fetch(url(m,year,next),{method:'HEAD',signal:AbortSignal.timeout(15000)});
   if(res.status===404)return data.period+' · нових файлів ще немає';
   if(!res.ok)throw Error('HTTP '+res.status);
 }
 const root=await fs.mkdtemp(join(tmpdir(),'netscope-'));
 try{
   for(const m of modes){
     const r=await fetch(url(m,year,next),{signal:AbortSignal.timeout(1200000)});
     if(!r.ok||!r.body)throw Error('HTTP '+r.status);
     await fs.writeFile(join(root,m+'.parquet'),r.body);
   }
   await python(['services/analytics/speed.py',root]);
   await publish('speed',merge(data,root,'',period));
   return 'оновлено до '+period;
 }finally{await fs.rm(root,{recursive:true,force:true})}
}
function parse(html,place){
 const clean=s=>s.replace(/<[^>]*>/g,' ').replaceAll('&nbsp;',' ').replaceAll('&amp;','&').replace(/\s+/g,' ').trim();
 const plain=clean(html);
 const end=plain.match(/12-month period \([^-]+- ([A-Za-z]+ \d{4})\)/)?.[1];
 const iso=plain.match(/For the period from [\d.]+ to \d\d\.(\d\d)\.(\d{4})/);
 const period=end?new Date(end+' 1 UTC').toISOString().slice(0,7):iso?iso[2]+'-'+iso[1]:null;
 if(!period||period<place.period||period>new Date().toISOString().slice(0,7))throw Error('period');
 const result={...place,period,links:undefined};
 for(const [mode,label] of [['fixed','Broadband'],['mobile','Mobile']]){
   const section=html.split(new RegExp('<h[1-4][^>]*>\\s*'+label+' Internet','i'))[1]?.split(/<\/table>/i)[0]??'';
   const rows=[];
   for(const [tr] of section.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)){
     const cells=[...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>clean(m[1]));
     if(cells.length!==4||!cells[0]||cells[0]==='All ISP'||!cells.slice(1).every(v=>/^\d+([,.]\d+)?$/.test(v)))continue;
     rows.push([cells[0].replace(/ Q\d .*Award winner.*/i,''),...cells.slice(1).map(v=>Number(v.replace(',','.')))]);
   }
   if((place[mode].length&&!rows.length)||rows.length>100)throw Error('structure');
   if(!place.path&&mode==='mobile'&&!['Kyivstar','Vodafone','lifecell'].every(k=>rows.some(r=>r[0]===k)))throw Error('incomplete');
   result[mode]=rows;
 }
 return result;
}
async function refreshProviders(){
 try{return await refreshPages()}catch(error){
   const places=await read('providers');
   const national=await reports(places[0]);
   if(!national)throw error;
   places[0]=national;
   await publish('providers',places);
   return 'Україна · звіти PDF, регіони · попередній зріз'+(error.message.startsWith('HTTP')?' ('+error.message+')':'');
 }
}
async function refreshPages(){
 const places=await read('providers');
 for(let i=0;i<places.length;i++){
   if(i)await new Promise(resolve=>setTimeout(resolve,1100));
   const r=await fetch('https://www.speedgeo.net/statistics/ukraine'+places[i].path,{
     headers:{'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36','Accept':'text/html,application/xhtml+xml','Accept-Language':'en-US,en;q=0.9'},
     signal:AbortSignal.timeout(15000)
   });
   if(!r.ok)throw Error('HTTP '+r.status);
   places[i]=parse(await r.text(),places[i]);
 }
 await publish('providers',places);
 return 'оновлено';
}
let busy=false;
export async function refresh(force=false){
 if(busy||process.env.ANALYTICS_UPDATE==='0')return;
 busy=true;
 try{
   const last=await read('status').catch(()=>({}));
   if(!force&&Date.now()-Date.parse(last.checked)<86400000)return;
   const safe=fn=>fn().catch(e=>{
     console.warn('Analytics',fn.name,e.message);
     return 'збережено попередні дані'+(/^HTTP \d+$/.test(e.message)?' ('+e.message+')':'');
   });
   const [speed,providers]=await Promise.all([safe(refreshSpeed),safe(refreshProviders)]);
   const status={speed,providers,checked:new Date().toISOString()};
   await publish('status',status);
   console.log('Analytics',status);
 }finally{busy=false}
}



