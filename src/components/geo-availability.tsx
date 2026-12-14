import {useEffect,useState} from 'react';
import {api,displayDate} from '@/lib/client';
import {availabilitySummary,regions,type GeoSnapshot} from '@/lib/geo-availability';
import {translate,useTranslator} from './language';

export function useGeoSnapshot(){
 const [data,update]=useState<GeoSnapshot>();
 const [offline,fail]=useState(false);
 useEffect(()=>{
   const abort=new AbortController();
   let timer:number;
   async function read(){
     let delay=30000;
     try{
       const result=await api<GeoSnapshot>('geo-availability',{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(7000)])});
       if(abort.signal.aborted)return;
       update(result);
       fail(false);
       const age=Date.now()-result.started;
       if(result.phase==='pending'||(result.phase==='checking'&&age<150000))delay=5000;
       else if(result.next>Date.now())delay=Math.min(result.next-Date.now()+2000,120000);
     }catch{if(!abort.signal.aborted)fail(true)}
     if(!abort.signal.aborted)timer=window.setTimeout(read,delay);
   }
   void read();
   return ()=>{abort.abort();clearTimeout(timer)};
 },[]);
 return {data,offline};
}

export function GeoCheck({service,report,offline}:{service:string;report?:GeoSnapshot;offline:boolean}){
 const en=useTranslator()===translate;
 const data=report?.results[service];
 const fresh=report&&data&&data.at>=report.started&&Date.now()<report.next&&!offline;
 const states=en?{ok:'Responded',redirect:'Redirect',limited:'Client error or restriction',error:'Server error',unknown:'Inconclusive',missing:'No probe'}:
 {ok:'Є відповідь',redirect:'Перенаправлення',limited:'Помилка запиту або обмеження',error:'Помилка сервера',unknown:'Без результату',missing:'Немає вузла'};
 const messages=en?{all:'All four locations returned a successful HTTP response.',redirect:'A location returned a redirect. Access to the destination is unconfirmed.',mixed:'Responses differ by country. Check the incident reports.',widespread:'Server errors in at least three countries. The website may be disrupted.',partial:'Insufficient evidence for a general assessment.'}:
 {all:'Усі чотири вузли отримали успішну HTTP-відповідь.',redirect:'Є перенаправлення. Доступність кінцевої сторінки з цього вузла не підтверджено.',mixed:'Відповіді різняться за країнами. Звірте дані з повідомленнями про збої.',widespread:'Помилки сервера у трьох або більше країнах. Можливий збій сайту.',partial:'Даних для загального висновку недостатньо.'};
 const countries=new Intl.DisplayNames(en?'en':'uk',{type:'region'});
 const reasons=en?{
   timeout:'Timed out',pending:'Probe did not finish in time',offline:'Probe offline',missing:'No probe',
   target:'Site or network path error',resolver:'DNS resolver error',internal:'Measurement service error',unknown:'Cause unknown'
 }:{
   timeout:'Час очікування вичерпано',pending:'Вузол не завершив вимір вчасно',offline:'Вузол відключений',missing:'Немає вузла',
   target:'Помилка сайту або маршруту',resolver:'Помилка DNS-сервера',internal:'Помилка сервісу вимірювання',unknown:'Причина невідома'
 };
 return <section className="geo-check">
   <div className="tele-row">
     <h3>{en?'Website access by country':'Доступність сайту за країнами'}</h3>
     <small>{en?'Automatic · every 16 min':'Автоматично · кожні 16 хв'}</small>
   </div>
   <div aria-live="polite">
     {data&&!fresh&&<small>{en?'Previous result':'Попередній результат'} · {displayDate(new Date(data.at).toISOString())}</small>}
     {data?<>{fresh&&<p><b>{messages[availabilitySummary(data.rows)]}</b></p>}
       <div className="geo-results">{data.rows.map(r=><div key={r.cc}>
         <b>{countries.of(r.cc)}</b>
         <span className={'badge '+(r.state==='ok'?'badge-ok':r.state==='error'?'badge-warn':'')}>{r.reason?reasons[r.reason]:states[r.state]}</span>
         <small>{r.code?'HTTP '+r.code:'—'}{r.ms!==null?' · '+r.ms+(en?' ms':' мс'):''}</small>
         {r.retry&&<small>{en?'Retested':'Повторний вимір'} · {displayDate(new Date(r.retry.at).toISOString())}<br/>{en?'First attempt':'Перша спроба'} · {reasons[r.retry.first]}</small>}
       </div>)}</div>
       {fresh&&<small>{en?'Measured':'Виміряно'} · {displayDate(new Date(data.at).toISOString())}</small>}
     </>:<small>{regions.map(cc=>countries.of(cc)).join(' · ')}</small>}
   </div>
   <small><a className="inline-button" href="https://globalping.io/" target="_blank" rel="noreferrer">Globalping ↗</a>
    {data&&<> · HTTPS {data.method??'HEAD'} · {data.host}{data.path??'/'}</>}
    {en?' · Checks the public homepage only.':' · Перевірка стосується лише головної сторінки сайту.'}</small>
 </section>
}
