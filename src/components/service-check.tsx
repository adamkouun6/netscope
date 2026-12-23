import {OutageTiles,TileDetail} from './outage-tiles';
import {tileData} from '@/lib/outage-tiles';
import {catalog,sources,kyivDate,type Signals} from '@/lib/service-signals';
import {useEffect,useState} from 'react';
import {api,displayDate} from '@/lib/client';
import type {DnsResult} from '@/lib/contracts';
import {community,type ServiceReport} from '@/lib/service-data';
import {useTranslator,translate} from './language';
import {GeoCheck,useGeoSnapshot} from './geo-availability';
import {AppPanel} from './app-health';

const sites=Object.keys(catalog);
const matchSite=(host:string)=>sites.find(n=>host===catalog[n].host||host===catalog[n].geoHost||host.endsWith('.'+catalog[n].host));
export function ServiceCheck({data,version,onMap}:{onMap:(name:string)=>void;data?:ServiceReport;version:number}){
 const en=useTranslator()===translate;
 const {data:geo,offline}=useGeoSnapshot();
 const stale=offline||!!geo?.next&&Date.now()>=geo.next;
 const checking=geo?.phase==='checking'&&Date.now()-geo.started<150000;
 const [snapshot,save]=useState<Signals>();
 const [pending,setPending]=useState(true);
 const [selected,select]=useState('Дія');
 useEffect(()=>{
   const ac=new AbortController();
   setPending(true);
   api<Signals>('service-signals',{signal:AbortSignal.any([ac.signal,AbortSignal.timeout(12000)])})
    .then(value=>{if(!ac.signal.aborted)save(value)})
    .catch(()=>{if(!ac.signal.aborted)save(undefined)})
    .finally(()=>{if(!ac.signal.aborted)setPending(false)});
   return ()=>ac.abort();
 },[version]);
 const fresh=snapshot&&Date.now()-snapshot.at<900000&&snapshot.at<=Date.now()+120000?snapshot:undefined;
 const missing=en?'No data':'Немає даних';
 const empty=pending&&!snapshot?'…':missing;
 const count=(name:string,source:keyof typeof sources)=>{
   if(source==='zbiy'&&fresh&&kyivDate(fresh.at)!==kyivDate(Date.now()))return null;
   return fresh?.reports.find(r=>r.name===name&&r.source===source)?.count??null;
 };
 const [input,set]=useState('');
 const [busy,wait]=useState(false);
 const [answer,show]=useState<{host:string;found:boolean|null}>();
 function status(name:string){
   const site=catalog[name];
   if(site.down||site.zbiy){
     const down=count(name,'down'),zbiy=count(name,'zbiy');
     if(down!==null)return (en?'Reports in 24h':'Скарг за добу')+' · '+down;
     if(zbiy!==null)return (en?'Reports today':'Скарг сьогодні')+' · '+zbiy;
     return empty;
   }
   const f=data?.feeds.find(f=>f.name===name);
   if(!data||!f?.available||Date.now()-data.at>900000)return en?'No data':'Немає даних';
   if(Object.hasOwn(community,name)){
     const count=f.events.filter(e=>e.start>=data.at-86400000&&e.start<=data.at).length;
     return (en?'Reports in 24h':'Скарг за добу')+' · '+count;
   }
   return f.events.some(e=>e.end===null)?(en?'Official incident':'Офіційний інцидент'):(en?'No active incidents':'Без активних інцидентів');
 }
 async function check(e:React.FormEvent){
   e.preventDefault();
   show(undefined);
   const host=input.trim().toLowerCase().replace(/\.$/,'');
   const site=matchSite(host);
   if(site)select(site);
   wait(true);
   try{
     const results=await Promise.allSettled(['A','AAAA'].map(type=>api<DnsResult>('dns?'+new URLSearchParams({name:host,type}),{signal:AbortSignal.timeout(9000)})));
     const rows=results.flatMap(r=>r.status==='fulfilled'?r.value.queries:[]);
     const found=rows.some(q=>q.records.some(record=>[1,28].includes(record.type)));
     show({host,found:found?true:rows.length===2&&rows.every(q=>['NODATA','NXDOMAIN'].includes(q.status))?false:null});
   }finally{wait(false)}
 }
 const match=answer&&matchSite(answer.host);
 const site=catalog[selected];
 const rows=site?fresh?.probes?.[site.host]??[]:[];
 const ukraine=rows.find(r=>r.cc==='UA');
 const countries=new Intl.DisplayNames(en?'en':'uk',{type:'region'});
 const url='https://explorer.ooni.org/search?test_name=web_connectivity&domain='+site?.host+'&since='+(fresh?.since??'');
 return <section className="service-check">
   <OutageTiles report={data} signals={fresh} geo={geo} pending={pending} selected={selected} onSelect={n=>{
     select(n);
     requestAnimationFrame(()=>{
       const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
       document.getElementById('outage-detail')?.scrollIntoView({behavior:reduce?'instant':'smooth',block:'start'});
       document.getElementById('outage-detail-heading')?.focus({preventScroll:true});
     });
   }}/>
   <details className="dns-check"><summary>{en?'Check a domain (DNS)':'Перевірити домен (DNS)'}</summary>
   <form onSubmit={check}>
     <input required maxLength={253} disabled={busy} value={input} onChange={e=>{set(e.target.value);show(undefined)}} placeholder="youtube.com" aria-label={en?'Domain':'Домен'} pattern={String.raw`[\p{L}\p{N}.\-]+[.][\p{L}\p{N}\-]+[.]?`} />
     <button disabled={busy} className="button primary">{busy?'…':en?'Check DNS':'Перевірити DNS'}</button>
   </form>
   <div role="status">{answer&&<p><strong>{answer.host}</strong> · {answer.found===true?(en?'DNS address found. Try opening the site on another network.':'DNS знайшов адресу. Спробуйте відкрити сайт через іншу мережу.'):answer.found===false?(en?'No address found. Check the domain.':'Адреси немає у відповіді DNS. Перевірте написання домену.'):(en?'DNS check inconclusive.':'Недостатньо даних DNS.')} {match&&status(match)}</p>}</div>
   <p className="muted">{en?'DNS resolution does not confirm site availability. Reports alone cannot confirm an outage.':'Адреса в DNS не гарантує доступності сайту. Скарги самі по собі не підтверджують аварію.'}</p>
   </details>
   <div className="signal-detail" id="outage-detail">
     <TileDetail tile={tileData(selected,data,fresh)} onMap={()=>onMap(selected)} onBack={()=>{
       const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
       const tile=document.querySelector<HTMLButtonElement>('.service-list button[aria-pressed="true"]');
       tile?.scrollIntoView({behavior:reduce?'instant':'smooth',block:'center'});
       tile?.focus({preventScroll:true});
     }}/>
     {site&&<>
     <small role="status">{stale?(en?'Updates unavailable':'Оновлення недоступне'):geo?.phase==='quota'?(en?'Checks paused':'Перевірки призупинено'):!geo||checking?(en?'Updating…':'Оновлюємо…'):geo.phase!=='ready'?(en?'Some checks unavailable':'Частина перевірок недоступна'):(en?'Website checks every 16 minutes':'Перевірки сайтів кожні 16 хвилин')}</small>
     <div className="tele-row"><h3>{selected} · {site.host}</h3>
       <small>{fresh?(en?'Collected ':'Отримано ')+displayDate(new Date(fresh.at).toISOString()):empty}</small></div>
     <AppPanel name={selected} issues={fresh?.issues?.[selected]} version={version}/>
     <GeoCheck service={selected} report={geo} offline={offline}/>
     <div className="signal-sources">
       {(['down','zbiy'] as const).map(source=>site[source]&&<div key={source}>
         <a className="inline-button" href={sources[source]+site[source]} target="_blank" rel="noreferrer">{source==='down'?'Down.com.ua':en?'Zbiy':'Збій'} ↗</a>
         <small>{source==='down'?(en?'Reports in 24h':'Скарги за 24 години'):(en?'Reports since midnight in Kyiv':'Скарги від початку доби за Києвом')}</small>
         <strong>{count(selected,source)??empty}</strong>
       </div>)}
       <div>
         <a className="inline-button" href={url} target="_blank" rel="noreferrer">OONI Explorer ↗</a>
         <small>{en?'Successful web tests in Ukraine':'Успішні вебперевірки в Україні'}{fresh&&' · '+(en?'since ':'від ')+fresh.since+' UTC'}</small>
         <strong>{ukraine?ukraine.ok+' / '+ukraine.total:empty}</strong>
       </div>
     </div>
     {rows.length>0&&<details className="more-menu" key={selected}>
       <summary>{en?'OONI by country':'OONI за країнами'} · {rows.length} · {en?'since':'від'} {fresh?.since} UTC</summary>
       <div className="probe-table"><table><caption className="sr-only">{en?'OONI by country':'OONI за країнами'}</caption><thead><tr>{(en?['Country','OK','Anomalies','Test failures','Total']:['Країна','Успішні','Аномалії','Помилки тесту','Усього']).map(t=><th key={t}>{t}</th>)}</tr></thead>
       <tbody>{rows.map(r=><tr key={r.cc}><td>{countries.of(r.cc)}</td><td>{r.ok}</td><td>{r.anomalies}</td><td>{r.failed}</td><td>{r.total}</td></tr>)}</tbody></table></div>
     </details>}
     <small>{en?'OONI measures website access, not app transactions. Missing measurements and test errors do not prove an outage.':'OONI перевіряє доступ до вебсайту. Відсутність вимірів чи помилки тесту не доводять збою. Роботу застосунку й платежів ці тести не перевіряють.'}</small>
     </>}
   </div>
   {data&&<small>{en?'World map data':'Дані світової мапи'} · {displayDate(new Date(data.at).toISOString())}</small>}
 </section>
}
