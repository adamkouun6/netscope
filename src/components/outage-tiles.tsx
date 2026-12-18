import {useEffect,useId,useState} from 'react';
import {Grid2X2,Grid3X3,Search} from 'lucide-react';
import {brands,hasWorldFeed,tileData,type ServiceTile} from '@/lib/outage-tiles';
import type {ServiceReport} from '@/lib/service-data';
import type {Signals} from '@/lib/service-signals';
import type {GeoSnapshot} from '@/lib/geo-availability';
import {displayDate} from '@/lib/client';
import {translate,useTranslator} from './language';
import './outage-tiles.css';

function Spark({values}:{values:number[]}){
 const id=useId().replaceAll(':','');
 const peak=Math.max(1,...values);
 const x=(i:number)=>2+i*116/Math.max(1,values.length-1);
 const line=values.map((v,i)=>(i?'L':'M')+x(i)+' '+(29-26*v/peak)).join(' ');
 return <svg className="spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
   <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".32"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
   <path d={line+' L118 32 L2 32Z'} fill={'url(#'+id+')'}/>
   <path d={line} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none"/>
   <circle cx={x(values.length-1)} cy={29-26*values[values.length-1]/peak} r="1.8" fill="currentColor"/>
 </svg>
}
function tone(t:ServiceTile,geoOk=false){
 return t.active?'incident':t.spike?'spike':(t.count!==null||geoOk)?'normal':'unknown';
}
function label(t:ServiceTile,en:boolean,pending=false,geoOk=false){
 if(t.active)return (en?'Active':'Активні')+' · '+t.active;
 if(t.spike)return en?'Report spike':'Сплеск скарг';
 if(t.count===null){
   if(geoOk)return en?'Operational':'Працює';
   if(pending)return en?'Updating…':'Оновлюємо…';
   return en?'No data':'Немає даних';
 }
 if(t.official)return en?'No active issues':'Без активних';
 if(t.count===0&&geoOk)return en?'Operational · 0':'Працює · 0 скарг';
 return (en?'Reports':'Скарги')+' · '+t.count+(t.today?(en?' today':' сьогодні'):'');
}
export function OutageTiles({report,signals,geo,pending=false,selected,onSelect}:{report?:ServiceReport;signals?:Signals;geo?:GeoSnapshot;pending?:boolean;selected:string;onSelect:(name:string)=>void}){
 const tr=useTranslator(),en=tr===translate;
 const [query,search]=useState(''),[filter,set]=useState(0),[small,resize]=useState(true),[showAll,setShowAll]=useState(false);
 useEffect(()=>{try{resize(localStorage.getItem('netscope:tiles')!=='large')}catch{}},[]);
 const isGeoOk=(name:string)=>{
   const entry=geo?.results[name];
   if(!entry?.rows?.length)return false;
   const ua=entry.rows.find(r=>r.cc==='UA');
   return ua?ua.state==='ok':entry.rows.some(r=>r.state==='ok');
 };
 const all=Object.keys(brands).map(n=>tileData(n,report,signals));
 const groups=[all,all.filter(t=>t.active),all.filter(t=>t.spike)];
 const names=en?['All','Active incidents','Report spikes']:['Усі','Активні інциденти','Сплеск скарг'];
 const filtered=groups[filter].filter(t=>[t.name,tr(t.name),brands[t.name]].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const canCollapse=!query.trim()&&filter===0&&filtered.length>12;
 const visible=canCollapse&&!showAll?filtered.slice(0,12):filtered;
 return <div className="outage-board" data-size={small?'compact':'large'}>
   <div className="board-tools">
    <label className="board-search"><Search size={17}/><input type="search" value={query} onChange={e=>search(e.target.value)} aria-label={en?'Find service':'Знайти сервіс'} placeholder={en?'Find service':'Знайти сервіс'}/></label>
    <div className="board-density">{[true,false].map((v,i)=><button type="button" key={i} aria-pressed={v===small} onClick={()=>{resize(v);try{localStorage.setItem('netscope:tiles',v?'small':'large')}catch{}}}>
    {v?<Grid3X3 size={16}/>:<Grid2X2 size={16}/>}{v?(en?'Compact':'Компактні'):(en?'Regular':'Звичайні')}</button>)}</div>
   </div>
   <div className="board-filters">{names.map((n,i)=><button type="button" key={i} aria-pressed={filter===i} onClick={()=>set(i)}>{n} <b>{groups[i].length}</b></button>)}</div>
   <div className="service-list">{visible.map(t=>{
    const geoOk=isGeoOk(t.name);
    return <button type="button" key={t.name} data-tone={tone(t,geoOk)} aria-pressed={selected===t.name} aria-controls="outage-detail" onClick={()=>onSelect(t.name)}>
     <span className="brand-row"><img alt="" src={'/brands/'+brands[t.name]+'.png'} width="28" height="28"/><b>{tr(t.name)}</b></span>
     {t.points?.length?<Spark values={t.points}/>:<span className="spark missing">{geoOk?'●':'—'}</span>}
     <span className="tile-state"><i/>{label(t,en,pending,geoOk)}</span>
    </button>;
   })}</div>
   {canCollapse&&<div className="board-more"><button type="button" className="button subtle" onClick={()=>setShowAll(v=>!v)}>
     {showAll?(en?'Show fewer services':'Згорнути список'):(en?`Show all ${filtered.length} services`:`Показати всі ${filtered.length} сервісів`)}
   </button></div>}
   {!visible.length&&<p role="status">{en?'No matches in this filter':'За цим фільтром немає збігів'}</p>}
   <details className="board-help"><summary>{en?'24 hours · How to read the charts':'24 години · Як читати графіки'}</summary>
    <p>{en?'Hourly community reports or new official incidents, scaled separately. Today starts at Kyiv midnight. A dash means no series. A spike requires at least 5 reports in the latest two hours and more than three times the preceding hourly average. Reports alone do not confirm an outage.':'За годинами показано скарги або початок офіційних інцидентів. Масштаб окремий для кожної плитки. «Сьогодні» — від опівночі за Києвом. Риска означає відсутність ряду. Сплеск — щонайменше 5 скарг за дві останні години із середньою частотою більш ніж утричі вищою за попередні 22 години. Скарги самі по собі не підтверджують збій.'}</p>
   </details>
 </div>;
}

export function TileDetail({tile,onMap,onBack}:{tile:ServiceTile;onMap:()=>void;onBack?:()=>void}){
 const tr=useTranslator(),en=tr===translate;
 const {name,source,at,points,count,official,today}=tile;
 const events=official?(en?'New incidents':'Нові інциденти'):(en?'Reports':'Скарги');
 return <div className="tile-summary" data-tone={tone(tile)}>
   <div className="tele-row"><div className="brand-row"><img alt="" width="32" height="32" src={'/brands/'+brands[name]+'.png'}/><h2 id="outage-detail-heading" tabIndex={-1}>{tr(name)}</h2></div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{onBack&&<button type="button" className="button subtle" onClick={onBack}>↑ {en?'Services':'До сервісів'}</button>}<button type="button" className="button" onClick={onMap}>{hasWorldFeed(name)?(en?'World map':'Карта світу'):(en?'City reports':'Скарги з міст')}</button></div></div>
   <p>{events} · {today?(en?'Today':'Сьогодні'):'24 '+(en?'h':'год')} · <strong>{count??'—'}</strong> {official&&' · '+label(tile,en)}</p>
   {points?.length?<><Spark values={points}/><div className="board-axis"><span>{today?'00:00':en?'24h ago':'24 год тому'}</span><span>{en?'Peak':'Максимум'} · {Math.max(...points)}</span><span>{en?'Latest':'Останній інтервал'} · {points.at(-1)}</span></div></>:null}
   {source&&at&&<small>{en&&source==='Збій'?'Zbiy':source} · {displayDate(new Date(at).toISOString())}</small>}
   {tile.spike&&<p>{en?'Reports increased. This does not confirm an outage.':'Скарг побільшало. Це не підтверджує збій.'}</p>}
 </div>
}
