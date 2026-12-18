'use client';

import {useEffect,useRef,useState} from 'react';
import {ExternalLink,Minus,Plus,RotateCcw,Search,RefreshCw} from 'lucide-react';
import world from '@/lib/world.json';
import fiber from '@/lib/opennet-lines.json';
import regions from '@/lib/regions.json';
import {cities as worldCities,uaCities,geantLines,km,type NetworkView,type RouteInfo} from '@/lib/backbone';
import {api} from '@/lib/client';
import {useTranslator,translate,locale} from './language';
import './backbone.css';

type Layer='ukraine'|'europe'|'world'|'fiber';
type Line=RouteInfo&{points?:number[][];name?:string};
const sources={
 ukraine:'https://rtt.retn.net/',
 europe:'https://backbone-map.geant.org/ui/map/availability',
 world:'https://weathermap.ovhcloud.com/',
 fiber:'https://github.com/Open-Telecoms-Data/OFDS-public-data/tree/main/Georgia/OpenNet'
};
const length=(coords:number[][])=>coords.slice(1).reduce((sum,b,i)=>sum+km(coords[i],b),0);
const cables:Line[]=fiber.map(({points,name},i)=>({
 id:String(i),a:'',b:'',points,name,count:1,active:0,load:null,capacity:null,state:'unknown'
})).filter(l=>length(l.points)>0).sort((a,b)=>length(b.points)-length(a.points));
const startLine=geantLines.find(l=>l.a==='KIE'&&l.b==='POZ_1')!;
const area={ukraine:[22.14,52.38,18.03],europe:[-18,60,56],world:[-180,86,360],fiber:[39.4,43.85,7.9]};
const formatTime=(date:string|number)=>new Date(date).toLocaleString(locale(),{dateStyle:'short',timeStyle:'short'});

export default function BackboneAtlas(){
 const en=useTranslator()===translate;
 const t=(uk:string,eng:string)=>en?eng:uk;
 const [layer,switchLayer]=useState<Layer>('europe');
 const [choice,select]=useState(startLine.id);
 const [query,search]=useState('');
 const [cache,store]=useState<Record<string,NetworkView>>({});
 const [failure,fail]=useState(false);
 const [busy,loading]=useState(false);
 const [version,retry]=useState(0);
 const [zoom,scale]=useState(1);
 const viewport=useRef<HTMLDivElement>(null);
 const globe=layer==='world',physical=layer==='fiber';
 const ua=layer==='ukraine';
 const cities=ua?uaCities:worldCities;
 const key=ua?'ukraine':globe?'world':choice;
 const view=cache[key];
 useEffect(()=>{
   fail(false);
   if(physical){loading(false);return}
   const controller=new AbortController();
   let pending=false;
   async function update(){
     if(document.hidden||pending)return;
     pending=true;loading(true);
     try{
       const data=await api<NetworkView>('backbone?line='+encodeURIComponent(key),{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(14000)])});
       if(!controller.signal.aborted){store(prev=>({...prev,[key]:data}));fail(false)}
     }catch{if(!controller.signal.aborted)fail(true)}
     finally{pending=false;if(!controller.signal.aborted)loading(false)}
   }
   void update();
   const timer=setInterval(update,ua?60000:300000);
   document.addEventListener('visibilitychange',update);
   return ()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',update)};
 },[key,physical,version,ua]);
 const rows:Line[]=physical?cables:globe||ua?view?.lines??[]:geantLines;
 const line=rows.find(r=>r.id===choice)??rows[0];
 const detail=globe||ua?line:view?.lines[0];
 const city=(id:string)=>cities[id][en?1:0];
 const name=(r:Line)=>r.name??city(r.a)+' — '+city(r.b);
 const match=(r:Line)=>[name(r),r.id,...(r.points?[]:[...cities[r.a],...cities[r.b]])].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 const filtered=rows.filter(match);
 const [west,north,width]=area[layer];
 const unit=1000/width;
 const project=([lng,lat]:number[])=>ua?[38.4+(lng-west)*52.1,25.3+(north-lat)*79.8]:[(lng-west)*unit,(north-lat)*1.26*unit];
 const location=(code:string)=>[cities[code][2],cities[code][3]];
 const coordinates=(r:Line)=>r.points??[location(r.a),location(r.b)];
 const route=(r:Line)=>{
   const projected=coordinates(r).map(project);
   if(physical)return 'M'+projected.join('L');
   const [[x,y],[u,v]]=projected;
   // Split trans-Pacific connections at the date line.
   if(globe&&Math.abs(x-u)>500){
     const dx=x<u?-1000:1000;
     return 'M'+x+','+y+'L'+(u+dx)+','+v+'M'+(x-dx)+','+y+'L'+u+','+v;
   }
   const bend=ua&&r.id==='HRK:ZPR'?-96:rows.some(s=>s!==r&&s.a===r.a&&s.b===r.b)?(r.id<rows.find(s=>s!==r&&s.a===r.a&&s.b===r.b)!.id?1:-1)*16:0;
   const d=Math.max(1,Math.hypot(u-x,v-y));
   return 'M'+x+','+y+'Q'+((x+u)/2-bend*(v-y)/d)+','+((y+v)/2+bend*(u-x)/d)+' '+u+','+v;
 };
 const ends=line?coordinates(line):[];
 const focus=ends.length?[ends[0],ends[ends.length-1]].map(project):[];
 const sites=physical?[]:[...new Set(rows.flatMap(r=>[r.a,r.b]))];
 const source=ua?'RETN':physical?'Open Net · OFDS':globe?'OVHcloud':'GÉANT';
 const state=detail?.state;
 const status=state==='up'?t('Працює','Up'):state==='down'?t('Не працює','Down'):state==='degraded'?t('Частково доступно','Degraded'):t('Немає даних','Unknown');
 const gb=t(' Гбіт/с',' Gbps');
 const changeZoom=(next:number,reset=false)=>{
   const el=viewport.current;
   if(!el)return;
   const x=reset?.5:(el.scrollLeft+el.clientWidth/2)/el.scrollWidth;
   const y=reset?.5:(el.scrollTop+el.clientHeight/2)/el.scrollHeight;
   scale(next);
   requestAnimationFrame(()=>el.scrollTo(el.scrollWidth*x-el.clientWidth/2,el.scrollHeight*y-el.clientHeight/2));
 };
 function choose(id:string){select(id);search('');changeZoom(1,true)}
 const options=[['ukraine',t('Україна','Ukraine')],['europe',t('Європа','Europe')],['world',t('Світ','World')],['fiber',t('Оптоволокно · Грузія','Fibre · Georgia')]] as const;
 return <section className="backbone">
  <header>
    <h2>{t('Магістральні мережі','Backbone networks')}</h2>
    <div className="bb-tabs">{options.map(([id,label])=><button key={id} aria-pressed={layer===id} onClick={()=>{
      switchLayer(id);choose(id==='ukraine'?'KIV:LVI':id==='europe'?startLine.id:'');
    }}>{label}</button>)}</div>
  </header>
  <div className="bb-grid">
    <div className="bb-map">
      <div ref={viewport} className="bb-scroll">
        <svg className={ua?'bb-ua':undefined} viewBox={ua?'0 0 1000 680':'0 0 1000 560'} style={{width:zoom*100+'%',height:zoom*100+'%'}} aria-label={t('Карта магістральних ліній','Backbone map')}>
          {ua?regions.map(r=><path className="bb-land" key={r.id} d={r.d}/>):<g transform={'translate('+(-unit*(west+180))+' '+(unit*1.26*(north-86))+') scale('+360/width+')'}>
            {world.map(f=><path className="bb-land" key={f.id} d={f.d.replace('m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z','m-.3 0a.3 .3 0 1 0 .6 0a.3 .3 0 1 0 -.6 0Z')}/>)}
          </g>}
          {rows.map(r=><g key={r.id} opacity={query&&!match(r)?.09:1} className="bb-link" onClick={()=>{select(r.id);search('')}}>
            <title>{name(r)}</title>
            <path d={route(r)} className="bb-target"/>
            <path d={route(r)} className="bb-wire" data-state={globe?r.state:undefined}/>
          </g>)}
          {line&&<path className="bb-selected" d={route(line)}/>}
          {ua&&rows.map(r=>{
            const [[x,y],[u,v]]=coordinates(r).map(project);
            return <text key={r.id} className="bb-rtt" x={(x+u)/2+(r.id==='DNK:ZPR'?42:r.id==='HRK:ZPR'?52:r.id==='DNK:HRK'?-12:0)} y={(y+v)/2+(r.id==='HRK:ZPR'?22:6)} textAnchor="middle" onClick={()=>{select(r.id);search('')}}>{r.rtt?.toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})??'—'}</text>
          })}
          {sites.map(site=>{
            const [x,y]=project(location(site));
            return <g key={site} pointerEvents="none">
              {ua&&<text x={site==='KIV'?x-48:site==='DNK'?x-59:Math.max(87,x)} y={y+(['ODS','ZPR','UZH'].includes(site)?31:-15)} textAnchor="middle">{city(site)}</text>}
              <circle cx={x} cy={y} r={4/Math.sqrt(zoom)} className="bb-hub"><title>{city(site)}</title></circle></g>
          })}
          {focus.map(([x,y],i)=>{
            const text=physical?String(i+1):city(i?line.b:line.a);
            const dx=Math.min(935,Math.max(65,x));
            const dy=y+(i&&y<516?32:-18);
            return <g key={i} pointerEvents="none">
              <circle className="bb-end" cx={x} cy={y} r={7}/>
              {!ua&&<text x={dx} y={dy<18?y+30:dy} textAnchor="middle">{text}</text>}
            </g>
          })}
        </svg>
      </div>
      <div className="bb-zoom">
        <button disabled={zoom>=5} aria-label={t('Наблизити','Zoom in')} onClick={()=>changeZoom(zoom+1)}><Plus/></button>
        <button disabled={zoom<=1} aria-label={t('Віддалити','Zoom out')} onClick={()=>changeZoom(zoom-1)}><Minus/></button>
        <button aria-label={t('Початковий масштаб','Reset zoom')} onClick={()=>changeZoom(1,true)}><RotateCcw/></button>
      </div>
      <span className="bb-count">{source} · {t('Ліній','Links')} {rows.length}</span>
    </div>
    <aside>
      <label><Search size={16}/><input type="search" value={query} onChange={e=>search(e.target.value)} placeholder={t('Місто або лінія','City or link')} aria-label={t('Знайти лінію','Find link')}/></label>
      {(globe||ua)&&!view&&busy&&<p role="status">{t('Завантажуємо мережу…','Loading network…')}</p>}
      {query?<div className="bb-results">{filtered.length?filtered.map(r=><button key={r.id} onClick={()=>choose(r.id)}>{name(r)}{!globe&&!ua?' · '+(physical?Number(r.id)+1:r.id.slice(-4)):''}</button>):t('Збігів немає','No matches')}</div>:
      line&&<>
        <select aria-label={t('Лінія','Link')} value={line.id} onChange={e=>choose(e.target.value)}>
          {rows.map(r=><option key={r.id} value={r.id}>{name(r)}{!globe&&!ua?' · '+(physical?Number(r.id)+1:r.id.slice(-4)):''}</option>)}
        </select>
        <h3>{name(line)}</h3>
        {ua&&<div className="bb-reading" aria-live="polite">{line.rtt!=null?line.rtt.toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})+t(' мс',' ms'):t('Немає виміру','No reading')} <small>RTT</small></div>}
        {!physical&&!ua&&<div className="bb-state" data-state={failure?'unknown':state}>{busy&&!view?t('Оновлення…','Updating…'):failure?t('Оновлення недоступне','Update unavailable'):status}</div>}
        <dl>
          <div><dt>{t('Оператор','Operator')}</dt><dd>{source}</dd></div>
          <div><dt>{physical?t('Довжина на карті','Mapped length'):t('По прямій','Air distance')}</dt><dd>≈ {Math.round(length(ends))} {t('км','km')}</dd></div>
          {ua?<><div><dt>{t('Мережа','Network')}</dt><dd>IP/MPLS</dd></div>
            <div><dt>{t('Міст на карті','Cities shown')}</dt><dd>{sites.length}</dd></div>
            <div><dt>{t('Автоперевірка','Auto-check')}</dt><dd>{t('Щохвилини','Every minute')}</dd></div></>:physical?<><div><dt>{t('Стан у наборі','Recorded state')}</dt><dd>{t('В експлуатації','Operational')}</dd></div>
            <div><dt>{t('Версія даних','Dataset')}</dt><dd>03.05.2026</dd></div></>:
          <>
            <div><dt>{globe?t('Сумарна ємність','Total capacity'):t('Ємність','Capacity')}</dt><dd>{detail?.capacity!=null?detail.capacity+gb:'—'}</dd></div>
            <div><dt>{globe?t('Найбільше навантаження','Highest utilisation'):t('Пік за 24 год','24h peak')}</dt><dd>{detail?.load?detail.load+'%':'—'}</dd></div>
            {globe?<><div><dt>{t('Активні канали','Active links')}</dt><dd>{detail.active} / {detail.count}</dd></div>
              <div><dt>{t('Мін. типовий RTT','Min typical RTT')}</dt><dd>{detail.rtt!=null?detail.rtt+t(' мс',' ms'):'—'}</dd></div>
              <div><dt>{t('Час даних','Data as of')}</dt><dd>{detail.updated?formatTime(detail.updated):'—'}</dd></div></>:
              <div><dt>{t('Піковий трафік за 24 год','24h peak traffic')}</dt><dd>{detail?.peak?detail.peak+gb:'—'}</dd></div>}
          </>}
        </dl>
      </>}
      {!physical&&<div className="bb-update">
        <span>{failure&&view?t('Збій оновлення · останні дані ','Update failed · last data ')+formatTime(view.checked):view?t('Перевірено','Checked')+' '+formatTime(view.checked):failure?t('Джерело недоступне','Source unavailable'):''}</span>
        <button disabled={busy} aria-label={t('Оновити','Refresh')} onClick={()=>retry(n=>n+1)}><RefreshCw size={15}/></button>
      </div>}
    </aside>
  </div>
  <div className="bb-legend">
    <span>{globe?t('Працює','Up'):t('Мережа','Network')}</span>
    <span className="bb-chosen">{t('Вибрана лінія','Selected link')}</span>
    {ua&&<span className="bb-unit">{t('RTT у мілісекундах','RTT in milliseconds')}</span>}
    {globe&&<><span className="bb-partial">{t('Частково доступно','Degraded')}</span>
      <span className="bb-down">{t('Не працює','Down')}</span>
      <span className="bb-unknown">{t('Стан невідомий','Unknown')}</span></>}
  </div>
  <footer>
    <p>{ua?t('Схема міжміських з’єднань RETN. RTT — час проходження сигналу туди й назад. Оператор не вказує час виміру, точну трасу кабелю, ємність і завантаження.','RETN intercity connections. RTT is round-trip time. Measurement time, physical cable paths, capacity and utilisation are unavailable.'):physical?t('Узагальнені траси за картою Open Net. Довжина приблизна, телеметрія недоступна.','Generalised Open Net routes. Lengths are approximate. No live telemetry.'):
      t('Лінії показують з’єднання між містами. Фактична траса кабелю може відрізнятися. Перевірка кожні 5 хв.','Lines show city connections. Physical cable routes may differ. Checked every 5 min.')}
      {' '}{globe&&t('Годинні дані із затримкою 1–2 год. Навантаження — найбільший діапазон серед каналів.','Hourly data delayed by 1–2 hours. Highest utilisation band across member links.')}
      {layer==='europe'&&t('Стан і піки для вибраної лінії надає GÉANT.','GÉANT reports status and peaks for the selected link.')}
    </p>
    <a href={sources[layer]} target="_blank" rel="noreferrer">{source} <ExternalLink size={14}/></a>
  </footer>
 </section>;
}
