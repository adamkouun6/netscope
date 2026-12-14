'use client';
import {useTranslator,locale} from './language';
import {useState,useEffect} from 'react';
import type {Identity,SpeedResult} from '@/lib/contracts';
import {type Dataset,type Mode,type Sample,minimumTests} from '@/lib/analytics';
import {compare,detectCity,nearest,regionOf,quarterLabel} from '@/lib/compare';
import {Busy,Notice} from './ui';

const fmt=(v:number)=>v.toLocaleString(locale(),{maximumFractionDigits:2});
export function Comparison({profile,result}:{profile:Identity|null;result:SpeedResult|null}){
  const tr=useTranslator();
 const [data,set]=useState<Dataset>();
 const [error,fail]=useState(false);
 const [override,choose]=useState<string>();
 const [area,select]=useState('');
 const [mode,change]=useState<Mode>('fixed');
 const [metric,by]=useState<1|2>(1);
 const [saved,restore]=useState<SpeedResult|null>(null);
 const [focus,view]=useState('UA');
 useEffect(()=>{
   const ac=new AbortController();
   fetch('/analytics/speed.json',{cache:'default',signal:AbortSignal.any([ac.signal,AbortSignal.timeout(10000)])}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(set).catch(()=>{if(!ac.signal.aborted)fail(true)});
   try{
     const history=JSON.parse(localStorage.getItem('netscope:speed-history')||'[]');
     restore(history.find((v:SpeedResult)=>v?.external===true&&Number.isFinite(v.download)&&Number.isFinite(v.upload)&&Number.isFinite(Date.parse(v.observedAt)))??null);
   }catch{}
   return ()=>ac.abort();
 },[]);
 if(!data)return error?<Notice error>{tr("Порівняння тимчасово недоступне")}</Notice>:<div className="data-loading"><Busy/></div>;
 const exact=detectCity(profile);
 const city=override??(exact||nearest(profile));
 const code=area||regionOf[city]||'';
 const ua=data.world.find(s=>s.id==='UA')!;
 const local=data.cities.find(s=>s.id===city),region=data.areas.find(s=>s.id===code);
 const places=[local,region,ua].filter((v):v is Sample=>!!v);
 const selected=places.find(s=>s.id===focus)??ua;
 const speed=result??saved;
 const measured=speed?.external?(metric===1?speed.download:speed.upload):null;
 const good=(r:Sample)=>r[mode]&&r[mode][0]>=minimumTests?r[mode][metric]:null;
 const max=Math.max(1,measured??0,...places.map(r=>good(r)??0));
 const history=Object.entries(selected.history??{}).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>{
   const m=v[mode==='mobile'?1:0];return {k,value:m&&m[0]>=minimumTests?m[metric]:null}
 });
 const peak=Math.max(1,...history.map(h=>h.value??0));
 return <section className="compare">
 <div className="tele-row"><h2>{tr("Моя швидкість")}</h2><span className="badge">Ookla · {tr(quarterLabel(data.period))}</span></div>
 <p className="muted">{speed?.external?(result?'Ваш тест':'Останній зовнішній тест')+' · '+speed.node+' · '+new Date(speed.observedAt).toLocaleString(locale()):<>{tr("Для порівняння запустіть")} <a href="/speed">{tr("спідтест із зовнішнім сервером")}</a>.</>}</p>
 <div className="stats-controls">
 <div className="segment">{(['fixed','mobile'] as const).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>change(m)}>{tr(m==='fixed'?'Фіксований':'Мобільний')}</button>)}</div>
 <div className="segment"><button aria-pressed={metric===1} onClick={()=>by(1)}>{tr("↓ Завантаження")}</button><button aria-pressed={metric===2} onClick={()=>by(2)}>{tr("↑ Віддача")}</button></div>
 </div>
 <div className="stats-controls">
 <select aria-label={tr("Місто порівняння")} value={city} onChange={e=>{choose(e.target.value);select('');view(e.target.value||'UA')}}><option value="">{tr("Виберіть місто")}</option>{data.cities.map(s=><option key={s.id} value={s.id}>{tr(s.name)}</option>)}</select>
 <select aria-label={tr("Регіон порівняння")} value={code} onChange={e=>{select(e.target.value);view(e.target.value);if(regionOf[city]!==e.target.value)choose('')}}><option value="">{tr("Виберіть регіон")}</option>{data.areas.slice().sort((a,b)=>a.name.localeCompare(b.name,'uk')).map(s=><option key={s.id} value={s.id}>{tr(s.name)}</option>)}</select>
 </div>
 <small>{tr(override===undefined&&city?(exact?'Місто за IP орієнтовне. ':'За IP обрано найближче місто у вибірці. '):'')}{tr("Перевірте місце та тип підключення на момент тесту. Для міста враховано радіус 10 км.")}</small>
 <div className="bench" aria-live="polite">
 {measured!=null&&<div><b>{tr("Ваш тест")}</b><span>{fmt(measured)} {tr("Мбіт/с")}</span><i style={{width:100*measured/max+'%'}}/></div>}
 {places.map(s=>{
   const ref=good(s),diff=compare(speed,s,mode,metric);
   return <div key={s.id}><b>{tr(s.name)}</b><span>{tr(ref==null?'Замало тестів':fmt(ref)+' Мбіт/с')}</span>
   {diff!=null&&<strong>{tr(diff>0?'+':'')}{fmt(diff)}%</strong>}
   <i style={{width:(ref??0)*100/max+'%'}}/></div>
 })}
 </div>
 <p className="muted">{tr("Відсоток показує, на скільки ваш результат вищий або нижчий за середній. Методики та сервери відрізняються.")}</p>
 <h3>{tr("Динаміка за кварталами · Мбіт/с")}</h3>
 <div className="segment">{places.map(s=><button key={s.id} aria-pressed={selected.id===s.id} onClick={()=>view(s.id)}>{tr(s.name)}</button>)}</div>
 <div className="quarters">{history.map(h=><div key={h.k}><b>{tr(h.value==null?'—':fmt(h.value))}</b><i style={{height:(h.value??0)*95/peak}}/><small>{tr(quarterLabel(h.k))}</small></div>)}</div>
 <small>{tr("Від 100 тестів · середні зважено за кількістю вимірів ·")} <a href="https://github.com/teamookla/ookla-open-data">Ookla Open Data</a> · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a></small>
 </section>
}

