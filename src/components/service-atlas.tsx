'use client';

import {useTranslator,translate} from './language';
import {platforms,problems} from '@/lib/service-data';
import {hasWorldFeed} from '@/lib/outage-tiles';
import {ServiceCheck} from './service-check';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Globe2, MapPin, Minus, Plus, RotateCcw } from 'lucide-react';
import { api, displayDate, post, userMessage } from '@/lib/client';
import { cities, serviceGroups, communityNames, community, inWindow, type ServiceReport, type Complaint } from '@/lib/service-data';
type Shapes = typeof import('@/lib/world.json');
import centers from '@/lib/centers.json';
import { Busy, Card, Notice } from './ui';
import dynamic from 'next/dynamic';
const IncidentMap=dynamic(()=>import('./incident-map'),{loading:()=> <Busy/>});

const points:Record<string,number[]>=centers;
const periods=[[0,'Активні'],[1,'24 години'],[7,'7 днів'],[30,'30 днів']] as const;
const date=(n:number)=>displayDate(new Date(n).toISOString());

function Catalog({reports}:{reports?:Complaint[]}) {
  const tr=useTranslator();
  return <>{Object.entries(serviceGroups).map(([group,items])=><optgroup label={tr(group)} key={group}>
    {items.map(n=><option value={n} key={n}>{tr(n)}{reports?' · '+reports.filter(r=>r.service===n).length:''}</option>)}
  </optgroup>)}</>;
}

function Geography({shapes,serviceName,local,counts,active,reported,selected,choose}:{
  shapes:Shapes;serviceName:(id:string)=>string;local:boolean;counts:Map<string,number>;active:Set<string>;reported:Set<string>;selected:string;choose:(id:string)=>void;
}) {
  const tr=useTranslator();
  const [zoom,setZoom]=useState(1);
  const [over,hover]=useState('');
  const scroll=useRef<HTMLDivElement>(null);
  function scale(next:number) {
    const el=scroll.current;
    if(!el)return;
    const x=(el.scrollLeft+el.clientWidth/2)/el.scrollWidth;
    const y=(el.scrollTop+el.clientHeight/2)/el.scrollHeight;
    setZoom(next);
    requestAnimationFrame(()=>el.scrollTo(x*el.scrollWidth-el.clientWidth/2,y*el.scrollHeight-el.clientHeight/2));
  }
  const focus=over||selected;
  const marks=local?Object.keys(cities):[...counts.keys()].filter(id=>points[id]);
  const names=local?(s:string)=>s:serviceName;
  const placed:number[][]=[];
  return <div>
    <div className="atlas-frame">
      <div className="atlas-scroll" ref={scroll}>
        <svg viewBox={local?'0 0 1000 680':'0 0 1000 510'} style={{width:zoom*100+'%',height:zoom*100+'%'}} aria-label={tr(local?'Повідомлення за містами України':'Географія інцидентів сервісів')}>
          {shapes.map(f=><path key={f.id} d={f.d} className={'shade-'+(active.has(f.id)?3:reported.has(f.id)?2:counts.has(f.id)?1:0)+(selected===f.id?' chosen':'')}
            style={local?{pointerEvents:'none'}:undefined} onMouseEnter={()=>hover(f.id)} onMouseLeave={()=>hover('')} onClick={()=>choose(selected===f.id?'':f.id)}>
            <title>{tr(f.name)}</title></path>)}
          {marks.sort((a,b)=>(counts.get(b)??0)-(counts.get(a)??0)).map(id=>{
            const [lat,lon]=local?[cities[id][1],cities[id][0]]:points[id];
            const x=local?(lon-21.4)*52:(lon+180)*1000/360;
            const y=local?(52.7-lat)*78:(86-lat)*3.5;
            const count=counts.get(id)??0;
            const label=names(id);
            const visible=focus===id||!placed.some(([px,py])=>Math.abs(x-px)*zoom<Math.max(125,label.length*12)&&Math.abs(y-py)*zoom<53);
            if(visible)placed.push([x,y]);
            return <g key={id} className="pin" transform={'translate('+x+' '+y+') scale('+1/Math.sqrt(zoom)+')'} onClick={()=>choose(selected===id?'':id)}
              onMouseEnter={()=>hover(id)} onMouseLeave={()=>hover('')}>
              <title>{tr(label)} · {tr(count)}</title>
              <circle r={count?15:6} fill={active.has(id)?'#bc294b':reported.has(id)?'#a45306':count?'#205ac6':'#405575'} stroke="#fff" strokeWidth={selected===id?5:2}/>
              {!!count&&<text y="5" textAnchor="middle" fill="white" fontSize="15" fontWeight="700">{tr(count)}</text>}
              {visible&&<text textAnchor={x>880?'end':x<105?'start':'middle'} className="pin-label" y={count?-21:-12}>{tr(label)}</text>}
            </g>;
          })}
        </svg>
      </div>
      <div className="atlas-controls">
        <button className="button" aria-label={tr("Збільшити")} disabled={zoom===5} onClick={()=>scale(zoom+1)}><Plus size={15}/></button>
        <button className="button" aria-label={tr("Зменшити")} disabled={zoom===1} onClick={()=>scale(zoom-1)}><Minus size={15}/></button>
        <button className="button" aria-label={tr("Скинути масштаб")} disabled={zoom===1} onClick={()=>scale(1)}><RotateCcw size={15}/></button>
      </div>
      <span className="atlas-hover">{tr(focus?names(focus)+' · '+(counts.get(focus)??0):local?'Оберіть місто':'Оберіть країну')}</span>
    </div>
    <div className="atlas-key"><span><i className="shade-0"/>{tr("Без записів")}</span><span><i className="shade-1"/>{tr(local?'Скарги за добу':'Завершені інциденти')}</span>{!local&&<><span><i className="shade-2"/>{tr("Є скарги")}</span><span><i className="shade-3"/>{tr("Є активні інциденти")}</span></>}</div>
  </div>;
}

function RegionalPanel({local,version,initial,onLocal}:{initial:string;onLocal:(s:string)=>void;local:boolean;version:number}) {
  const tr=useTranslator();
  const [shapes,setShapes]=useState<Shapes>();
  const countries=useMemo(()=>new Map(shapes?.map(f=>[f.id,f.name])),[shapes]);
  const serviceName=(id:string)=>countries.get(id)??id;
  const [data,save]=useState<ServiceReport>();
  const [reports,receive]=useState<Complaint[]>();
  const [failure,fail]=useState('');
  const [duration,period]=useState(7);
  const [service,filter]=useState(initial);
  const [selected,choose]=useState('');
  const [city,setCity]=useState('');
  const [subject,setSubject]=useState(initial);
  const [platform,setPlatform]=useState('');
  const [problem,setProblem]=useState('');
  const [message,tell]=useState('');
  const [sending,send]=useState(false);
  const revision=useRef(0);
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const ac=new AbortController();
    const current=++revision.current;
    const opts={signal:AbortSignal.any([ac.signal,AbortSignal.timeout(14000)])};
    async function load(){
      try{
        // Load only the selected layer, in parallel with the live report.
        if(local){
          const [map,rows]=await Promise.all([import('@/lib/regions.json'),api<Complaint[]>('city-reports',opts)]);
          if(ac.signal.aborted)return;
          setShapes(map.default);
          if(revision.current===current)receive(rows);
        }else{
          const [map,report]=await Promise.all([import('@/lib/world.json'),api<ServiceReport>('service-map',{...opts,cache:version?'reload':'default'})]);
          if(ac.signal.aborted)return;
          setShapes(map.default);
          save(report);
        }
        fail('');
      }catch(e){if(!ac.signal.aborted)fail(userMessage(e));}
    }
    void load();
    return ()=>ac.abort();
  },[version,local]);
  useEffect(()=>{if(list.current)list.current.scrollTop=0;},[service,duration,selected]);
  async function submit(){
    send(true);tell('');
    try{
      const result=await api<Complaint[]>('city-reports',post({city,service:subject,platform:platform||undefined,problem:problem||undefined}));
      setProblem('');setPlatform('');
      revision.current++;
      receive(result);fail('');choose(city);filter(subject);tell('Дякуємо. Повідомлення додано на 24 години.');
    }catch(e){tell(userMessage(e));}finally{send(false);}
  }
  const all=data?.feeds.flatMap(f=>f.events.map(e=>({...e,service:f.name})))??[];
  const byTime=all.filter(e=>inWindow(e,data!.at,duration));
  const rows=byTime.filter(e=>!service||e.service===service).sort((a,b)=>Number(a.end!==null)-Number(b.end!==null)||b.start-a.start);
  const visible=rows.filter(e=>!selected||(selected==='unknown'?!e.areas.length:e.areas.includes(selected)));
  const unknown=rows.filter(e=>!e.areas.length).length;
  const counts=new Map<string,number>(),active=new Set<string>(),reported=new Set<string>();
  const reportCount=rows.filter(e=>e.community).length;
  const social=communityNames.find(n=>n===service);
  function selectService(name:string){
    filter(name);choose('');
    if(Object.hasOwn(community,name)&&duration===0)period(7);
  }
  const add=(id:string)=>counts.set(id,(counts.get(id)??0)+1);
  for(const r of rows)for(const id of r.areas){add(id);if(r.community)reported.add(id);if(r.end===null)active.add(id);}
  const complaints=(reports??[]).filter(r=>!service||service===r.service);
  for(const r of complaints)add(r.city);
  const cityRows=complaints.filter(r=>!selected||r.city===selected);
  const missing=data?.feeds.filter(f=>!f.available).map(f=>f.name)??[];
  const ready=!!shapes&&(local?!!reports:!!data);
  return <Card className="detail-card atlas service-card">
    {!local&&<ServiceCheck data={data} version={version} onMap={name=>{
      if(!hasWorldFeed(name)){onLocal(name);return}
      selectService(name);period(1);
      requestAnimationFrame(()=>document.getElementById("service-map-heading")?.scrollIntoView({block:"start"}));
    }}/>}
    <div className="tele-row"><h2 id="service-map-heading">{tr(local?'Повідомлення з міст України':'Світова мапа сервісів')}</h2>
      {!local&&<div className="segment">{periods.map(([d,label])=><button key={d} disabled={!!social&&d===0} aria-pressed={duration===d} onClick={()=>{period(d);choose('');}}>{tr(label)}</button>)}</div>}
    </div>
    {failure&&<Notice error>{tr(failure)} {tr(ready?'Показано попередні дані.':'')}</Notice>}
    {!ready&&!failure&&<Busy label={tr("Збираємо повідомлення…")}/>}
    {ready&&<>
      {!local&&<div className="community-picks" role="group" aria-label={tr("Сервіси зі скаргами користувачів")}>
        {communityNames.map(n=><button key={n} aria-pressed={service===n} onClick={()=>selectService(service===n?'':n)}>{tr(n)}</button>)}
      </div>}
      <div className="service-filters">
        <select aria-label={tr("Фільтр сервісів")} value={service} onChange={e=>selectService(e.target.value)}>
          <option value="">{tr("Усі сервіси")}</option>
          {local?<Catalog reports={reports}/>:['Скарги · Outage.Report','Офіційні інциденти'].map((group,i)=>
            <optgroup key={group} label={tr(group)}>{data?.feeds.filter(f=>Object.hasOwn(community,f.name)===(i===0)).map(f=>
              <option key={f.name} value={f.name}>{tr(f.name)} · {f.available?(duration===0&&!i?tr('скарги'):byTime.filter(e=>e.service===f.name).length):tr('недоступно')}</option>)}</optgroup>)}
        </select>
        <select aria-label={tr("Територія")} value={selected} onChange={e=>choose(e.target.value)}>
          <option value="">{tr(local?'Усі міста':'Усі країни')}</option>
          {!local&&<option value="unknown">{tr("Без географії ·")} {tr(unknown)}</option>}
          {(local?Object.keys(cities):Array.from(new Set([...shapes.map(s=>s.id),...counts.keys()])).sort((a,b)=>serviceName(a).localeCompare(serviceName(b),'uk'))).map(id=>
            <option key={id} value={id}>{tr(local?id:serviceName(id))} · {tr(counts.get(id)??0)}</option>)}
        </select>
        {(selected||service)&&<button className="button" onClick={()=>{filter('');choose('');}}>{tr("Скинути фільтри")}</button>}
        <span>{tr(local?'Останні 24 години':date(data!.at))}</span>
      </div>
      {missing.length>0&&<Notice error>{tr("Немає відповіді від")} {tr(missing.join(', '))}{tr(". Вибірка неповна.")}</Notice>}
      <div className="service-totals">{(local?
        [['Скарг',complaints.length],['Міст',counts.size],['Сервісів',new Set(complaints.map(r=>r.service)).size]]:
        [['Скарг',reportCount],['Інцидентів',rows.length-reportCount],['Активних',rows.filter(e=>e.end===null).length],['Країн',counts.size],['Без географії',unknown]]).map(([label,n])=>
          <span key={label}>{tr(label)} <b>{tr(n)}</b></span>)}</div>
      {!local && <p className="muted">{duration===0?'Тут показано лише активні офіційні інциденти. Для скарг виберіть період.':<>
        <a href={social?'https://outage.report/'+community[social]:'https://outage.report/'} target="_blank" rel="noreferrer">Outage.Report ↗</a> {tr("· Лише останні публічні скарги. Країна вказує місце повідомлення. Скарга сама по собі не підтверджує збій сервісу.")}
      </>}</p>}
      <div className="atlas-layout">
        <Geography {...{shapes,serviceName,local,counts,active,reported,selected,choose}}/>
        <aside>
          <div className="tele-row"><strong>{tr(selected?(selected==='unknown'?'Без географії':local?selected:serviceName(selected)):local?'Міста зі скаргами':social?'Скарги користувачів':'Інциденти й скарги')}</strong>
            {selected&&<button className="button" onClick={()=>choose('')}>{tr("Усі")}</button>}</div>
          <div className="atlas-list" ref={list}>
            {local&&!selected&&[...counts].sort((a,b)=>b[1]-a[1]).map(([id,n])=><button key={id} onClick={()=>choose(id)}>{tr(id)}<b>{tr(n)}</b></button>)}
            {local&&selected&&[...new Set(cityRows.map(r=>r.service))].map(n=><button key={n} onClick={()=>filter(n)}>{tr(n)}<b>{cityRows.filter(r=>r.service===n).length}</b></button>)}
            {(local?!cityRows.length:!visible.length)&&<p className="muted">{tr("Немає записів за цими фільтрами. Це не гарантує доступності сервісу.")}</p>}
            {!local&&visible.map((e,i)=><a key={e.url+'-'+e.start+'-'+i} target="_blank" rel="noreferrer" href={e.url}>
              <strong className="inline-title">{tr(e.service)} <ArrowUpRight size={13}/></strong>
              <small className={e.community?'community-origin':e.end===null?'lost':''}>{tr(e.state)} · {tr(date(e.start))}</small>
              <span>{tr(e.title)}</span>
              <small>{e.areas.map(serviceName).map(tr).join(', ')||tr('Точну країну не визначено')}</small>
              {!!e.details.length&&<small>{tr(e.details.join(' · '))}</small>}
            </a>)}
          </div>
        </aside>
      </div>
      {local?<form className="report-city" onSubmit={e=>{e.preventDefault();void submit();}}>
        <h3>{tr("Повідомити про збій")}</h3>
        <p className="muted">{tr("Місто й сервіс відобразяться у загальній статистиці NetScope на 24 години. Одна скарга на сервіс за годину з одного підключення. Повідомлення користувачів не перевірені.")}</p>
        <p className="muted">{tr===translate?'Optional platform and issue are public with the report.':'Вибрані платформа й тип проблеми також будуть публічними. Їх можна не вказувати.'}</p>
        <div className="service-filters">
          <select required aria-label={tr("Місто для скарги")} value={city} onChange={e=>setCity(e.target.value)}><option value="">{tr("Ваше місто")}</option>{Object.keys(cities).map(c=><option key={c} value={c}>{tr(c)}</option>)}</select>
          <select aria-label={tr===translate?'Platform':'Платформа'} value={platform} onChange={e=>setPlatform(e.target.value)}><option value="">{tr===translate?'Platform':'Платформа'}</option>{platforms.map(p=><option key={p}>{p}</option>)}</select>
          <select aria-label={tr===translate?'Issue':'Тип проблеми'} value={problem} onChange={e=>setProblem(e.target.value)}><option value="">{tr===translate?'Issue':'Тип проблеми'}</option>{Object.entries(problems).map(([ua,en])=><option key={ua} value={ua}>{tr===translate?en:ua}</option>)}</select>
          <select required aria-label={tr("Сервіс для скарги")} value={subject} onChange={e=>setSubject(e.target.value)}><option value="">{tr("Оберіть сервіс")}</option><Catalog/></select>
          <button className="button primary" disabled={sending}>{tr("Повідомити")}</button>
        </div>
        {message&&<Notice>{tr(message)}</Notice>}
      </form>:<p className="muted">{tr("Для офіційних інцидентів країни визначено за згаданими вузлами й регіонами. Маркери підсумовують скарги й інциденти. Один інцидент може охоплювати кілька країн. Маркер показує країну, а не точну адресу або масштаб збою. Джерела публікують обмежену історію.")}</p>}
      <small>{tr(local?'Межі · geoBoundaries, © OpenStreetMap contributors · ODbL 1.0':'Natural Earth · world-countries · Outage.Report · офіційні сторінки статусу')}</small>
    </>}
  </Card>;
}
export default function ServiceAtlas({version,radarEnabled=false}:{version:number;radarEnabled?:boolean}){
  const tr=useTranslator();
  const [mode,set]=useState('services');
  const [initial,start]=useState('');
  return <>
    <div className="segment map-tabs">
      <button aria-pressed={mode==='services'} onClick={()=>set('services')}><Globe2 size={17}/>{tr("Сервіси світу")}</button>
      <button aria-pressed={mode==='local'} onClick={()=>{start('');set('local')}}><MapPin size={17}/>{tr("Міста України")}</button>
      <button aria-pressed={mode==='network'} onClick={()=>set('network')}>{tr(radarEnabled?"Мережі та DDoS":"Мережеві сигнали")}</button>
    </div>
    {mode==='network'?<IncidentMap version={version} radarEnabled={radarEnabled}/>:<RegionalPanel initial={mode==='local'?initial:''} onLocal={name=>{
      start(name);set('local');
      requestAnimationFrame(()=>document.querySelector('.map-tabs')?.scrollIntoView({block:'start'}));
    }} key={mode} local={mode==='local'} version={version}/>}
  </>;
}

