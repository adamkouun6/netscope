import {useEffect,useState} from 'react';
import {actions,type AppHealth,type Issues} from '@/lib/app-health';
import {problems,type Complaint} from '@/lib/service-data';
import {api,displayDate} from '@/lib/client';
import {translate,useTranslator} from './language';

export function AppPanel({name,issues,version}:{name:string;issues?:Issues;version:number}){
 const en=useTranslator()===translate;
 const [report,save]=useState<AppHealth>();
 const [reports,receive]=useState<Complaint[]>();
 const [loading,wait]=useState(true);
 useEffect(()=>{
   const ac=new AbortController();
   const signal=AbortSignal.any([ac.signal,AbortSignal.timeout(24000)]);
   let timer:number|undefined;
   function read(retry:boolean){
   api<AppHealth>('app-health',{signal}).then(v=>{
     if(ac.signal.aborted)return;
     if(retry&&!v.at)timer=window.setTimeout(()=>read(false),10000);
     save(v);
   })
     .catch(()=>{if(!ac.signal.aborted)save(undefined)}).finally(()=>{if(!ac.signal.aborted)wait(false)});
   }
   read(true);
   api<Complaint[]>('city-reports',{signal}).then(r=>{if(!ac.signal.aborted)receive(r)}).catch(()=>{if(!ac.signal.aborted)receive(undefined)});
   return ()=>{ac.abort();clearTimeout(timer)};
 },[version]);
 const current=report&&Date.now()-report.at<20*60000?report:undefined;
 const checks=current?.checks[name];
 const android=report?.android&&Date.now()-report.android.at<20*60000?report.android:undefined;
 const mobile=android?.apps[name];
 const official=name==='Discord'||name==='Zoom';
 const tg=name==='Telegram';
 const labels=en?{ok:official?'Operational':'Valid response',unknown:'No data',degraded:'Degraded',outage:'Incident',maintenance:'Maintenance',invalid:'Unexpected response',observations:'Measurements'}:
 {ok:official?'Працює':'Дані отримано',unknown:'Немає даних',degraded:'Працює повільніше',outage:'Збій',maintenance:'Технічні роботи',invalid:'Неочікувані дані',observations:'Виміри'};
 const launch=en?{search:'Search results displayed',opened:'App screen opened',blocked:'System dialog',missing:'Not installed on test device',unknown:'Launch not confirmed'}:
 {search:'Пошук показав результати',opened:'Відкрився екран застосунку',blocked:'Системне вікно',missing:'На тестовому пристрої не встановлено',unknown:'Запуск не підтверджено'};
 const counts=new Map<string,number>();
 for(const r of reports??[]){
   if(r.service!==name||(!r.platform&&!r.problem))continue;
   const key=[r.platform,r.problem&&(en?problems[r.problem]:r.problem)].filter(Boolean).join(' · ');
   counts.set(key,(counts.get(key)??0)+1);
 }
 return <section className="app-check" aria-label={en?'App and features':'Застосунок і функції'}>
  <div className="tele-row"><h3>{en?'App and features':'Застосунок і функції'}</h3>
   {current&&checks&&<small>{displayDate(new Date(current.at).toISOString())}</small>}
  </div>
  {checks?<><small>{official?(en?'Official component status':'Офіційний статус компонентів'):tg?(en?'OONI · successful Telegram connectivity tests since ':'OONI · успішні тести доступу до Telegram від ')+checks[0].since+' UTC':(en?'Public service check from NetScope':'Перевірка публічної функції із сервера NetScope')}</small>
   <div className="app-grid">{checks.map(t=><div key={t.label}>
    <a className="inline-button" target="_blank" rel="noreferrer" href={t.source}>{en?t.english:t.label} ↗</a>
    <span className={'badge '+(t.status==='ok'?'badge-ok':['degraded','outage','invalid'].includes(t.status)?'badge-warn':'')}>{t.status==='observations'?t.ok+' / '+t.total:labels[t.status]}</span>
   </div>)}</div>
  </>:<small>{loading?'…':en?'No current independent feature check.':'Немає актуальної незалежної перевірки функцій.'}</small>}
  <p>{en?'Android emulator':'Емулятор Android'} {android?.version} · <b>{mobile?launch[mobile]:en?'No launch data':'Немає даних про запуск'}</b></p>
  {android&&mobile&&mobile!=='missing'&&<small>{displayDate(new Date(android.at).toISOString())}</small>}
  <small>{en?'Each result applies only to the named feature. Sign-in, payments and user accounts are not tested.':'Кожен результат стосується лише вказаної функції. Вхід в акаунти, платежі та особисті дані не перевіряємо.'}</small>
  {issues&&<div className="app-feedback">
    <a className="inline-button" href={'https://www.down.com.ua/status/'+issues.slug} target="_blank" rel="noreferrer">{en?'User reports by issue':'Скарги за типом проблеми'} · Down.com.ua ↗</a>
    <div className="badge-row">{Object.entries(issues.counts).map(([label,count])=><span className="badge" key={label}>{en?actions[label]:label==='avtoryzuvatysya'?'Авторизація':label} · {count}</span>)}</div>
  </div>}
  <small>{en?'NetScope reports with details · 24h':'Скарги NetScope з уточненнями · 24 год'} · {reports?counts.size?[...counts].map(([label,n])=>label+' × '+n).join(', '):'0':'—'}</small>
 </section>
}
