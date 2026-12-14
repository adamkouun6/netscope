'use client';
import {useEffect,useState} from 'react';
import {Activity,Server,RotateCw,Play,Square,Plus,Trash2} from 'lucide-react';
import {useTranslator,locale} from './language';
import {Card,Busy,Notice,IconBox} from './ui';
import './server-lab.css';

import {Calibration} from './calibration';
import regions from '@/lib/regions.json';
export const cities={kyiv:'Київ',dnipro:'Дніпро',lviv:'Львів',odesa:'Одеса'};
type City=keyof typeof cities;
type Entry={id:string;company:string;email:string;city:City;mbps:number;at:number};
export type Row={ping:number|null;restarts:number;uptime:{days:number;ok:number;count:number}[];city:City;state:'online'|'offline'|'stale'|'failed'|'starting';busy?:string;
  stats?:{port:number;cpu:number;rss:number;active:number;sent:number;received:number;reserved:number;dailyMiB:number;labMiB:number;labUsed:number;uptime:number};
  history:number[];result?:{ms:number;at:number}};
type Snapshot={nodes:Row[];applications:Entry[]};
const mib=(n:number)=>+(n/1048576).toFixed(2);
async function lab(body?:object){
 const res=await fetch('/api/local-lab',{cache:'no-store',signal:AbortSignal.timeout(16000),headers:{'x-lab':'1','content-type':'application/json'},
   ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 if(!res.ok)throw Error(String(res.status));
 return res.json();
}
function SystemStatus(){
 const [stats,set]=useState<Record<string,number>|null>(null);
 const uk=locale()==='uk-UA';
 useEffect(()=>{
   const ctrl=new AbortController();
   const load=async()=>{
    try{
      const r=await fetch('/api/system-status',{cache:'no-store',signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(3000)])});
      if(!r.ok)throw Error();
      set(await r.json());
    }catch{if(!ctrl.signal.aborted)set(null)}
   };
   void load();
   const id=setInterval(load,5000);
   return ()=>{clearInterval(id);ctrl.abort()};
 },[]);
 return <Card className="detail-card"><h2>{uk?'Стан вебсервера':'Web server status'}</h2>
 {stats?<><div className="tele-row">
 <b>CPU {stats.cpu}% · RAM {stats.rss} MiB</b>
 <span>{uk?'Активні запити':'Active requests'} · {stats.active} / {stats.total}</span>
 <span>{uk?'Помилки та обриви':'Errors and disconnects'} · {stats.errors}</span></div>
 <p>P50 · {stats.p50} ms　 P95 · {stats.p95} ms　 P99 · {stats.p99} ms</p>
 <small>{uk?'Останні 1024 відповіді · затримка циклу подій P95':'Last 1024 responses · event loop delay P95'} · {stats.lag} ms</small></>:<span>—</span>}</Card>
}
export default function Lab({join,admin=false,canManage}:{join:boolean;admin?:boolean;canManage:boolean}){
 const tr=useTranslator();
 const t=(uk:string,en:string)=>locale()==='uk-UA'?uk:en;
 const [focus,select]=useState<City>('kyiv');
 const [data,set]=useState<Snapshot>();
 const [disabled,disable]=useState(false);
 const [failed,fail]=useState(false);
 const [pending,wait]=useState('');
 const [error,warn]=useState(false);
 const [saved,save]=useState('');
 const [removing,remove]=useState('');
 const [revision,refresh]=useState(0);
 useEffect(()=>{
   if(join)return;
   let retries=0,live=true,timer:ReturnType<typeof setTimeout>;
   async function poll(){
     try{
       const next=await lab();
       if(live){retries=0;set(next);fail(false)}
     }catch(e){if(live)fail(true);if(e instanceof Error&&['404','403'].includes(e.message)){if(live)disable(true);return}retries++}
     if(live)timer=setTimeout(poll,Math.max(document.hidden?5000:1000,1000*2**Math.min(5,retries)));
   }
   void poll();
   return ()=>{live=false;clearTimeout(timer)};
 },[join,revision]);
 async function execute(key:string,params:object){
   if(pending)return;
   wait(key);warn(false);
   try{
     const answer=await lab(params);
     if(join)save(answer.id);
     refresh(v=>v+1);remove('');
   }catch{warn(true)}
   finally{wait('')}
 }
 const message=error&&<Notice error>{t('Операцію не завершено. Перевірте дані й доступність локального сервера.','Operation failed. Check your input and the local server.')}</Notice>;
 const online=data?.nodes.filter(n=>n.state==='online')??[];
 const labels={online:t('Працює','Online'),offline:t('Зупинено','Stopped'),stale:t('Немає оновлень','Stale'),starting:t('Запуск','Starting'),failed:t('Помилка','Failed')};
 if(join)return <div className="lab">
  <div className="hero"><div><h1>{tr('Стати сервером NetScope')}</h1>
   <p>{t('Запропонуйте майданчик для регіональних тестів швидкості.','Offer a location for regional speed tests.')}</p></div></div>
  <div className="lab-grid">
   <Card className="detail-card">
    <IconBox icon={Server}/><h2>{t('Умови пілота','Pilot requirements')}</h2>
    <p>Linux · Docker Compose · 2 vCPU · 2 GB RAM</p>
    <p>{t('Публічна IP-адреса, HTTPS і симетричний канал від 1 Гбіт/с. Потрібен дозвіл оператора на публічні вимірювання.','Public IP, HTTPS and a symmetric 1 Gbps or faster link. Public measurements require operator approval.')}</p>
    <p className="muted">{t('Локальна версія зберігає заявки на цьому комп’ютері до видалення. Зовнішньої відправки й автоматичного підключення немає.','The local edition stores applications on this computer until deleted. No external submission or automatic onboarding.')}</p>
    <a className="button" href="#admin">{t('Кабінет адміністратора','Admin console')}</a>
   </Card>
   <Card className="detail-card">
    <h2>{t('Заявка оператора','Operator application')}</h2>
    {message}
    {saved?<><Notice>{t('Заявку збережено локально','Application saved locally')} · {saved.slice(0,8)}</Notice>
      <button className="button" onClick={()=>save('')}>{t('Нова заявка','New application')}</button></>:
    <form onSubmit={e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      void execute('apply',{action:'apply',company:form.get('company'),city:form.get('city'),email:form.get('email'),mbps:Number(form.get('mbps')),consent:form.has('consent')});
    }}>
     <label>{t('Назва оператора','Operator name')}<input required minLength={2} maxLength={100} name="company"/></label>
     <label>{t('Місто розміщення','Server city')}<select name="city">{Object.entries(cities).map(([id,name])=><option key={id} value={id}>{tr(name)}</option>)}</select></label>
     <label>Email<input type="email" required name="email" maxLength={160}/></label>
     <label>{t('Канал, Мбіт/с','Port, Mbps')}<input type="number" required name="mbps" min={1000} max={100000} defaultValue={1000}/></label>
     <label className="muted"><input type="checkbox" required name="consent"/> {t('Погоджуюся на локальне збереження контактів','I agree to local storage of my contact details')}</label>
     <button className="button primary" disabled={!!pending}>{t('Зберегти заявку','Save application')}</button>
    </form>}
   </Card>
  </div>
 </div>;
 const point={kyiv:[484,171],dnipro:[702,336],lviv:[125,210],odesa:[493,487]};
 const selected=data?.nodes.find(n=>n.city===focus);
 return <div className="lab">
  <div className="hero"><div><h1>{admin?t('Кабінет адміністратора','Admin console'):tr('Панель серверів')}</h1>
   <p>{t('Локальна лабораторія · Усі чотири вузли працюють на одному ПК. Назви міст умовні.','Local lab · All four nodes share this PC. City names are labels.')}</p></div>
   {canManage&&<a className="button" href="#partner"><Plus size={16}/>{tr('Стати сервером NetScope')}</a>}</div>
  {canManage&&<div className="lab-actions"><a href={admin?'#servers':'#admin'} className="button">{admin?tr('Панель серверів'):t('Кабінет адміністратора','Admin console')}</a></div>}
  {message}
  {disabled?<Notice>{t('Лабораторію вимкнено.','Lab is disabled.')}</Notice>:failed?<Notice error>{t('Локальна панель недоступна. Повторюємо підключення.','Local dashboard unavailable. Reconnecting.')}</Notice>:!data?<Busy/>:<>
   <div className="lab-overview"><strong>{online.length} / 4 {t('активні','online')}</strong>
    <span>RAM · {online.reduce((sum,n)=>sum+(n.stats?.rss??0),0)} MiB</span>
    <span>{t('Передачі','Transfers')} · {online.reduce((sum,n)=>sum+(n.stats?.active??0),0)}</span>
    {admin&&<span>{t('Заявки','Applications')} · {data.applications.length}</span>}
   </div>
   {!admin&&<><Calibration nodes={data.nodes}/>
   <div className="lab-grid">
    <Card className="detail-card"><h2>{t('Карта локальних вузлів','Local node map')}</h2>
     <svg viewBox="0 0 1000 680" role="group" aria-label={tr('Україна')}>
      {regions.map(r=><path key={r.id} d={r.d} fill="var(--surface-raised)" stroke="var(--muted)" strokeWidth="1.5"/>)}
      {data.nodes.map(n=><g key={n.city} transform={'translate('+point[n.city].join(' ')+')'} tabIndex={0} role="button" aria-label={tr(cities[n.city])} style={{cursor:'pointer'}} onClick={()=>select(n.city)} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();select(n.city)}}}>
        <circle r={focus===n.city?27:18} fill={n.state==='online'?'#009c78':'#d55236'} stroke="var(--text)" strokeWidth={3}/>
        <text y={-40} textAnchor="middle" fontSize={34} fontWeight="bold" fill="var(--text)">{tr(cities[n.city])}</text>
        <text y={65} textAnchor="middle" fontSize={28} fill="var(--text)">{n.state==='online'?(n.history.at(-1)??0)+' '+tr('Мбіт/с'):'—'}</text>
      </g>)}
     </svg>
    </Card>
    {selected&&<Card className="detail-card"><h2>{tr(cities[focus])} · {labels[selected.state]}</h2>
     <p>HTTP {selected.ping??'—'} {tr('мс')} · CPU {selected.stats?.cpu??'—'}% · RAM {selected.stats?.rss??'—'} MiB</p>
     <h3>{t('Доступність за перевірками','Probe availability')}</h3>
     {selected.uptime.map(u=><div key={u.days} className="tele-row"><span>{u.days===1?'24 '+t('год','h'):u.days+t(' днів',' days')}</span><strong>{u.count?(100*u.ok/u.count).toFixed(2)+'%':'—'}</strong><small>{u.ok} / {u.count}</small></div>)}
     <p className="muted">{t('HTTP кожні 10 с. Лише спостережені періоди, зведені за годинами. Автовідновлень','HTTP every 10 s. Observed periods only, grouped hourly. Automatic restarts')} · {selected.restarts}</p>
    </Card>}
   </div></>}
   {admin&&<SystemStatus/>}
   {admin&&<div className="lab-grid">{data.nodes.map(n=>{
    const s=n.stats,online=n.state==='online',city=tr(cities[n.city]),peak=Math.max(1,...n.history);
    return <Card className="detail-card" key={n.city}>
      <div className="tele-row"><h2><Server size={19}/> {city}</h2><span className={'badge '+(online?'badge-ok':'badge-warn')}>{labels[n.state]}</span></div>
      {s&&online?<><div className="tele-row muted"><code>127.0.0.1:{s.port}</code><span>CPU {s.cpu}% · RAM {s.rss} MiB</span></div>
       <div className="tele-row"><strong>{n.history.at(-1)??0} {tr('Мбіт/с')}</strong><small className="muted">{t('Пік за 60 с','60 s peak')} · {Math.max(0,...n.history)}</small></div>
       <svg className="lab-plot" viewBox="0 0 300 54" preserveAspectRatio="none" role="img" aria-label={city+' '+t('трафік','traffic')}>
         {[12,25,38,51].map(y=><path key={y} d={'M0 '+y+'H300'} stroke="var(--border)"/>)}
         <polyline points={n.history.map((v,i)=>[(60-n.history.length+i)*5+3,51-48*v/peak].join(',')).join(' ')} fill="none" stroke="var(--action)" strokeWidth="2"/>
       </svg>
       <div className="tele-row muted"><span>↓ {mib(s.sent)} MiB · ↑ {mib(s.received)} MiB</span><span>{t('Запити','Active')} · {s.active}</span></div>
       <div><progress className="progress" max={s.dailyMiB} value={mib(s.reserved)}/><small className="muted">{t('Бюджет','Budget')} · {mib(s.reserved)} / {s.dailyMiB} MiB</small></div>
       <small className="muted">{t('Симуляції на ПК','PC simulations')} · {mib(s.labUsed)} / {s.labMiB} MiB</small>
      </>:<p className="muted">{t('Немає актуальних показників','No current metrics')}</p>}
      <div className="lab-actions">
       {(online?['test','restart','stop']:n.state==='stale'?['restart','stop']:['start']).map(action=>{
         const [Icon,text]=action==='test'?[Activity,t('Тест 16 МіБ','Test 16 MiB')]:action==='restart'?[RotateCw,t('Перезапустити','Restart')]:action==='stop'?[Square,t('Зупинити','Stop')]:[Play,t('Запустити','Start')];
         return <button className={'button '+(action==='test'||action==='start'?'primary':'')} key={action} disabled={!!pending||!!n.busy||n.state==='starting'} aria-label={text+' · '+city} onClick={()=>void execute(n.city+action,{city:n.city,action})}><Icon size={14}/>{pending===n.city+action||n.busy===action?'…':text}</button>;
       })}
      </div>
      {online&&n.result&&<small className="muted">{new Date(n.result.at).toLocaleTimeString(locale())} · HTTP {n.result.ms} {tr('мс')} · 8 + 8 MiB ✓</small>}
    </Card>;
   })}</div>}
   {admin&&<><p className="muted">{t('Графік показує суму завершених передач за секунду. CPU виміряно відносно одного ядра. Перезапуск скидає лічильники вузла. Тести не потрапляють до рейтингу інтернету.','Charts show completed transfers per second. CPU is relative to one core. Restart resets node counters. Lab tests do not enter internet rankings.')}</p>
   <Card className="detail-card"><h2>{t('Заявки операторів','Operator applications')}</h2>
    {!data.applications.length&&<p className="muted">{t('Локальних заявок ще немає.','No local applications yet.')}</p>}
    {data.applications.map(a=><div className="tele-row" key={a.id}><div><b>{a.company}</b> · {tr(cities[a.city])} · {a.mbps} {tr('Мбіт/с')}<p className="muted">{a.email} · {new Date(a.at).toLocaleString(locale())}</p></div>
     {removing===a.id?<div className="lab-actions"><button className="button" disabled={!!pending} onClick={()=>void execute(a.id,{action:'remove',id:a.id})}>{t('Підтвердити видалення','Confirm deletion')}</button><button className="button" onClick={()=>remove('')}>{t('Скасувати','Cancel')}</button></div>:<button className="button" onClick={()=>remove(a.id)}><Trash2 size={16}/>{t('Видалити','Delete')}</button>}</div>)}
   </Card></>}
  </>}
 </div>;
}
