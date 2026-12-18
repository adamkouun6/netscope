'use client';

import {useTranslator,locale} from './language';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { api, displayDate } from '@/lib/client';
import { intersect, type Layer, type MapReport } from '@/lib/incident-map';
type Shape = { id: string; name: string; d: string };
import { Card, Busy, Notice } from './ui';

const layers = {ukraine:'Україна',world:'Світ',attacks:'DDoS · HTTP'};
const radar='https://radar.cloudflare.com/security-and-attacks';
const date=(n:number)=>displayDate(new Date(n).toISOString());
const pct=(n:number)=>new Intl.NumberFormat(locale(),{maximumFractionDigits:3}).format(n)+'%';

export default function IncidentMap({version,radarEnabled=false}:{version:number;radarEnabled?:boolean}) {
  const tr=useTranslator();
  const [layer,switchTo]=useState<Layer>('ukraine');
  const [days,period]=useState(7);
  const [selected,select]=useState('');
  const [hover,point]=useState('');
  const [zoom,resize]=useState(1);
  const [shapes,setShapes]=useState<Shape[]>([]);
  const [result,save]=useState<{layer:Layer;data:MapReport}|null>(null);
  const [failed,fail]=useState(false);
  const scroller=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const ac=new AbortController();
    fail(false);
    const shapeLoad = layer==='ukraine' ? import('@/lib/regions.json') : import('@/lib/world.json');
    Promise.all([
      shapeLoad,
      api<MapReport>('incident-map?layer='+layer,{signal:AbortSignal.any([ac.signal,AbortSignal.timeout(12000)])})
    ])
      .then(([mod,data])=>{if(!ac.signal.aborted){setShapes(mod.default);save({layer,data});}})
      .catch(()=>{if(!ac.signal.aborted)fail(true);});
    return ()=>ac.abort();
  },[version,layer]);
  useEffect(()=>{list.current?.scrollTo(0,0);},[selected,days,layer]);
  const data=result?.layer===layer?result.data:null;
  const ready=data?.status==='ready'&&shapes.length>0;
  const attack=layer==='attacks';
  const local=layer==='ukraine';
  const availableLayers=(Object.keys(layers) as Layer[]).filter(k=>k!=='attacks'||radarEnabled);
  const names=new Map(shapes.map(r=>[r.id,r.name]));
  const events=data?intersect(data.events,data.at,days):[];
  const values=new Map<string,number>(attack?Object.entries(data?.shares??{}):[]);
  for(const e of events) {
    if(!names.has(e.id)) names.set(e.id,e.label);
    values.set(e.id,(values.get(e.id)??0)+1);
  }
  const ranked=[...values].sort((a,b)=>b[1]-a[1]);
  const name=(id:string)=>names.get(id)??id;
  const score=(id:string)=>values.has(id)?(attack?pct(values.get(id)!):String(values.get(id))):'—';
  const level=(id:string)=>{
    const n=values.get(id);
    return !n?0:attack?(n>=5?3:n>=1?2:1):(n>=5?3:n>=2?2:1);
  };
  function zoomTo(next:number) {
    const el=scroller.current;
    if(!el) return;
    const x=(el.scrollLeft+el.clientWidth/2)/el.scrollWidth;
    const y=(el.scrollTop+el.clientHeight/2)/el.scrollHeight;
    resize(next);
    requestAnimationFrame(()=>el.scrollTo(x*el.scrollWidth-el.clientWidth/2,y*el.scrollHeight-el.clientHeight/2));
  }
  return <Card className="detail-card atlas">
    <div className="tele-row">
      <h2>{tr("Мапа мережевих подій")}</h2>
      <div className="segment">{availableLayers.map(k=>
        <button key={k} aria-pressed={layer===k} onClick={()=>{switchTo(k);select('');point('');resize(1);}}>{tr(layers[k])}</button>)}</div>
    </div>
    <div className="tele-row atlas-sub">
      <span>{tr(attack?'Cloudflare Radar · частка HTTP-атак за 7 днів':'IODA · сигнали, що перетинають період')}{tr(ready?' · '+date(data.at):'')}{attack&&<> · <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noreferrer">CC BY-NC 4.0</a></>}</span>
      {!attack&&<div className="segment">{[1,7].map(n=><button key={n} aria-pressed={days===n} onClick={()=>{period(n);select('');}}>{tr(n===1?'24 години':'7 днів')}</button>)}</div>}
    </div>
    {failed || data?.stale || data?.status==='unavailable'?<Notice error>{tr("Джерело тимчасово недоступне.")}{tr(ready?' Показано попередню вибірку.':'')}</Notice>
      :!data?<Busy label={tr("Отримуємо дані мапи…")}/>
      :data.status==='unconfigured'?<Notice>{tr("Для шару DDoS потрібен токен Cloudflare Radar.")} <a href={radar} target="_blank" rel="noreferrer">{tr("Відкрити публічний Radar ↗")}</a></Notice>:null}
    {ready && <>
      <div className="atlas-layout">
        <div>
          <div className="atlas-frame">
            <div className="atlas-scroll" ref={scroller}>
              <svg viewBox={local?'0 0 1000 680':'0 0 1000 510'} style={{width:zoom*100+'%',height:zoom*100+'%'}} aria-label={tr(local?'Області України':'Країни світу')}>
                {shapes.map(s=><path key={s.id} d={s.d} className={'shade-'+level(s.id)+(selected===s.id?' chosen':'')}
                  onMouseEnter={()=>point(s.id)} onMouseLeave={()=>point('')} onClick={()=>select(s.id)}>
                  <title>{tr(s.name)} · {tr(score(s.id))}</title></path>)}
              </svg>
            </div>
            <div className="atlas-controls">{[[Plus,'Збільшити',Math.min(5,zoom+1)],[Minus,'Зменшити',Math.max(1,zoom-1)],[RotateCcw,'Скинути масштаб',1]].map(([Icon,label,n])=>{
              const Symbol=Icon as typeof Plus;
              return <button className="button" key={String(label)} aria-label={String(label)} disabled={zoom===n} onClick={()=>zoomTo(Number(n))}><Symbol size={15}/></button>;
            })}</div>
            <span className="atlas-hover">{tr(hover||selected?name(hover||selected)+' · '+score(hover||selected):'Оберіть територію')}</span>
          </div>
          <div className="atlas-key">{(attack?['Поза вибіркою','<1%','1–5%','≥5%']:['Без записів','1 сигнал','2–4','5+']).map((s,i)=><span key={s}><i className={'shade-'+i}/>{tr(s)}</span>)}</div>
        </div>
        <aside>
          <div className="tele-row"><strong>{tr(selected?name(selected):attack?'Частка атак':'Сигнали · '+events.length+' / Території · '+ranked.length)}</strong>
            {selected&&<button className="button" onClick={()=>select('')}><X size={14}/>{tr("Усі")}</button>}</div>
          <div className="atlas-list" ref={list}>
            {!selected && ranked.map(([id])=><button key={id} onClick={()=>{point('');select(id);}} onMouseEnter={()=>point(id)} onMouseLeave={()=>point('')}><span>{tr(name(id))}</span><b>{tr(score(id))}</b></button>)}
            {((selected&&!values.has(selected))||!ranked.length)&&<p>{tr("У вибірці немає записів. Це не гарантує відсутності подій.")}</p>}
            {selected&&attack&&values.has(selected)&&<p>{tr(score(selected))} {tr("· частка HTTP-атак у статистиці Radar")}</p>}
            {selected&&events.filter(e=>e.id===selected).map((e,i)=><a href={e.link} target="_blank" rel="noreferrer" key={i}>
              <strong>{tr(e.source)} <ArrowUpRight size={14}/></strong><small>{tr(date(e.start))} · {Math.round((e.end-e.start)/60000)} {tr("хв")}</small>
            </a>)}
          </div>
        </aside>
      </div>
      {data.partial&&<Notice>{tr("Джерело повернуло обмежену вибірку. Частина подій може бути відсутня.")}</Notice>}
    </>}
    <p className="muted">{tr(attack?'Країна визначається за платіжними даними клієнта Cloudflare. Статистика не встановлює місце нападника чи факт атаки на конкретний сайт.':'Сигнали IODA показують аномалії доступності. Причина невідома. Обласні та загальнонаціональні вимірювання незалежні.')}</p>
    <small>{local?<a href="https://www.geoboundaries.org/" target="_blank" rel="noreferrer">{tr("Межі · geoBoundaries UKR ADM1, спрощено · ODbL 1.0")}</a>:<a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">{tr("Межі · Natural Earth")}</a>} · <a href={attack?radar:'https://ioda.inetintel.cc.gatech.edu/'} target="_blank" rel="noreferrer">{tr(attack?'Cloudflare Radar':'IODA')}</a></small>
  </Card>;
}


