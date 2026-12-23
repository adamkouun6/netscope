'use client';
import {useTranslator,useLocale,locale,translate} from './language';
import {localized} from '@/lib/site';
import {useEffect,useState} from 'react';
import {ArrowUpRight,ArrowUpDown,ChevronRight,ChevronLeft,Search} from 'lucide-react';
import {matchText,ranking,minimumTests,type Mode,type Dataset} from '@/lib/analytics';
import {Comparison} from './comparison';
import {CommunityRanking} from './community-ranking';
import {Providers,type Place} from './provider-ranking';
import type {Identity,SpeedResult} from '@/lib/contracts';
import {quarterLabel} from '@/lib/compare';

import dynamic from 'next/dynamic';
const BackboneAtlas=dynamic(()=>import('./backbone-atlas'),{loading:()=> <Busy/>});
const RegionChart=dynamic(()=>import('./region-chart'),{loading:()=> <div className="skeleton" style={{aspectRatio:'1000 / 680'}} aria-hidden="true"/>});
import {Card,Busy,Notice} from './ui';

const w3='https://w3techs.com/technologies/overview/';
import {menu,type Topic} from './topics';
const tables:Record<string,{cols:string[];note:string;url:string;source:string}>={
  atlas:{cols:['Країна','ASN','IPv4-адреси','Виділення IPv6'],note:'Реєстрації та виділення ресурсів за країнами. Для IPv6 підраховано записи про виділення блоків, а не окремі адреси чи маршрути BGP.',url:'https://ftp.ripe.net/pub/stats/ripencc/nro-stats/latest/',source:'NRO · 11.12.2026'},
  asn:{cols:['ASN','Організація','Видно у BGP'],note:'Автономні системи, зареєстровані в Україні. Назви наведено за довідником RIPE.',url:'https://stat.ripe.net/data/country-asns/data.json?resource=UA&lod=1',source:'RIPEstat · 10.12.2026'},
  zones:{cols:['Зона','Тип','Адміністратор'],note:'Активні доменні зони верхнього рівня. Для України шукайте .ua та .укр.',url:'https://www.iana.org/domains/root/db',source:'IANA · 12.12.2026'},
  top_level_domain:{cols:['Зона','Сайтів, %'],note:'Використання доменних зон серед сайтів у вибірці W3Techs.' ,url:w3+'top_level_domain',source:'W3Techs · 12.12.2026'},
};
const pageSize=20;
function useNumber(){
  const lang=useLocale();
  return (v:number)=>v.toLocaleString(lang,{maximumFractionDigits:2});
}
function useFile<T>(key:string, initial?: T | null){
  const tr=useTranslator();
  const [data,set]=useState<{key:string;value:T}|undefined>(() => initial ? { key, value: initial } : undefined);
  const [error,fail]=useState(false);
  const [version,retry]=useState(0);
  useEffect(()=>{
    const ac=new AbortController();
    fail(false);
    fetch('/analytics/'+key+'.json',{cache:'default',signal:AbortSignal.any([ac.signal,AbortSignal.timeout(12000)])})
      .then(r=>{if(!r.ok)throw Error();return r.json();})
      .then(value=>{if(!ac.signal.aborted)set({key,value});})
      .catch(()=>{if(!ac.signal.aborted)fail(true);});
    return ()=>ac.abort();
  },[key,version]);
  const current = data?.key === key ? data.value : (initial ?? null);
  return {data: current, loading: error && !current ? <Notice error>{tr("Не вдалося отримати таблицю.")} <button onClick={()=>retry(v=>v+1)}>{tr("Повторити")}</button></Notice> : <div className="data-loading"><Busy/></div>};
}

function Table({cols,rows,order,onSort,descending,caption}:{cols:string[];rows:(string|number)[][];order?:number;onSort?:(i:number)=>void;descending?:boolean;caption?:string}) {
  const tr=useTranslator();
  const num=useNumber();
  const [query,search]=useState('');
  const [page,go]=useState(0);
  const found=rows.filter(r=>matchText(r.map(tr).join(' '),query));
  const pages=Math.max(1,Math.ceil(found.length/pageSize));
  const current=Math.min(page,pages-1);
  return <>
    <div className="stats-tools">
      <label><Search size={16}/><input type="search" aria-label={tr("Пошук у таблиці")} placeholder={tr("Пошук у таблиці")} value={query} onChange={e=>{search(e.target.value);go(0);}}/></label>
      <span>{num(found.length)} {tr("з")} {num(rows.length)}</span>
    </div>
    <div className="table-wrap" tabIndex={0} role="region" aria-label={tr(caption ?? "Таблиця даних")}><table>
      <thead><tr>{cols.map((c,i)=><th key={c} aria-sort={order===i?(descending?'descending':'ascending'):undefined}>
        {onSort?<button onClick={()=>{onSort(i);go(0);}}>{tr(c)} {order===i?(descending?'↓':'↑'):<ArrowUpDown size={12}/>}</button>:tr(c)}
      </th>)}</tr></thead>
      <tbody>{found.slice(current*pageSize,(current+1)*pageSize).map((row,j)=>
        <tr key={j} className={/Україна · UA|^\.ua$|^\.укр /.test(row.join(' '))||row.includes('.ua')?'native-row':''}>{row.map((v,i)=>
          <td key={i}>{typeof v==='string'&&/^AS\d{1,10}$/.test(v)?<a href={localized('/asn/'+v.slice(2),tr===translate)}>{v}</a>:tr(typeof v==='number'?num(v):v)}</td>)}</tr>)}</tbody>
    </table></div>
    {!found.length&&<p className="muted">{tr("Нічого не знайдено. Спробуйте інший запит.")}</p>}
    {pages>1&&<div className="stats-pages">
      <button className="button" aria-label={tr("Попередня сторінка")} disabled={!current} onClick={()=>go(current-1)}><ChevronLeft size={16}/></button>
      {tr(current+1)} / {tr(pages)}
      <button className="button" aria-label={tr("Наступна сторінка")} disabled={current>=pages-1} onClick={()=>go(current+1)}><ChevronRight size={16}/></button>
    </div>}
  </>;
}
function Reference({topic}:{topic:Topic}){
  const tr=useTranslator();
  const num=useNumber();
  const [market,mode]=useState(false);
  const key=market?'top_level_domain':topic;
  const {data,loading}=useFile<(string|number)[][]>(key);
  const [sort,order]=useState(-1);
  const [desc,direction]=useState(true);
  const cms=key==='content_management';
  const t=tables[key]??{
    cols:cms?['CMS','Усі сайти, %','Серед відомих CMS, %']:['Провайдер','Сайтів, %'],
    note:key==='web_hosting'?'Частка сайтів за хостинг-провайдером. Рейтинг окремих IP за кількістю доменів у цьому наборі відсутній.':
      cms?'Частка серед усіх сайтів вибірки та серед сайтів, для яких W3Techs визначила CMS.':'Частка сайтів у вибірці W3Techs, які використовують провайдера. На одному сайті може бути кілька провайдерів.',
    url:w3+key,source:'W3Techs · 12.12.2026'
  };
  const rows=(data??[]).map((r,i)=>[i+1,...r]);
  if(sort>=0)rows.sort((a,b)=>{
    const x=a[sort],y=b[sort];
    const first=x==='<0,1'?0:x,second=y==='<0,1'?0:y;
    return (typeof first==='number'&&typeof second==='number'?first-second:String(first).localeCompare(String(second),'uk',{numeric:true}))*(desc?-1:1);
  });
  return <>
    {topic==='zones'&&<div className="segment">{['Реєстр IANA','Частка сайтів'].map((n,i)=><button key={n} aria-pressed={market===!!i} onClick={()=>{mode(!!i);order(-1);}}>{tr(n)}</button>)}</div>}
    <p className="muted">{tr(t.note)}</p>
    {key==='asn'&&data&&<p className="analytics-total">{tr("Зареєстровано")} <b>{num(data.length)}</b> {tr("· Видно у BGP")} <b>{num(data.filter(r=>r[2]==='Так').length)}</b></p>}
    {data?<Table key={key} cols={['№',...t.cols]} rows={rows} order={sort} descending={desc} onSort={i=>{order(i);direction(i===sort?!desc:typeof rows[0]?.[i]==='number'&&i!==0);}}/>:loading}
    <a href={t.url} target="_blank" rel="noreferrer">{tr(t.source)} <ArrowUpRight size={14}/></a>
  </>;
}

function SpeedRanking({global, initialSpeedData}:{global:boolean; initialSpeedData?: Dataset | null}){
  const tr=useTranslator();
  const num=useNumber();
  const {data,loading}=useFile<Dataset>('speed', initialSpeedData);
  const [mode,choose]=useState<Mode>('fixed');
  const [city,cities]=useState(false);
  const [metric,by]=useState(1);
  const [area,select]=useState('UA-30');
  if(!data)return loading;
  const key=global?'world':city?'cities':'areas';
  const rows=ranking(data[key],mode,metric);
  const ua=data.world.find(s=>s.id==='UA')![mode]!;
  const selected=rows.find(r=>r.id===area);
  const labels=['Тестів','Завантаження','Віддача','Затримка'];
  const metricText=(v:number)=>num(v)+[' тестів',' Мбіт/с',' Мбіт/с',' мс'][metric];
  const leader=rows[0];
  const valid=rows.filter(r=>r.eligible);
  return <>
    <span className="badge">{tr(quarterLabel(data.period))}</span><div className="stats-controls">
      <div className="segment">{(['fixed','mobile'] as const).map(k=><button key={k} aria-pressed={mode===k} onClick={()=>choose(k)}>{tr(k==='fixed'?'Фіксований':'Мобільний')}</button>)}</div>
      {!global&&<div className="segment"><button aria-pressed={!city} onClick={()=>cities(false)}>{tr("Області")}</button><button aria-pressed={city} onClick={()=>cities(true)}>{tr("Міста")}</button></div>}
      <select aria-label={tr("Показник рейтингу")} value={metric} onChange={e=>by(+e.target.value)}>{[1,2,3,0].map(i=><option key={i} value={i}>{tr(labels[i])}</option>)}</select>
    </div>
    <div className="stats-highlights">
      <div><small>{tr("Україна ·")} {tr(labels[metric].toLowerCase())}</small><strong>{tr(metricText(ua[metric]))}</strong><small>{num(ua[0])} {tr("тестів у вибірці")}</small></div>
      <div><small>{tr("Перше місце ·")} {tr(leader.name)}</small><strong>{tr(metricText(leader.values![metric]))}</strong><small>{num(leader.values![0])} {tr("тестів")}</small></div>
    </div>
    {key==='areas'&&selected&&<div className="speed-geo">
      <RegionChart {...{rows,area,select,valid,metricText,metric}}/>
      <div>
        <select aria-label={tr("Регіон України")} value={area} onChange={e=>select(e.target.value)}>{data.areas.slice().sort((a,b)=>a.name.localeCompare(b.name,'uk')).map(s=><option key={s.id} value={s.id}>{tr(s.name)}</option>)}</select>
        <p>{tr(selected.rank?'Місце '+selected.rank+' з '+valid.length:'Недостатньо тестів')}</p>
        {[1,2,3,0].map(i=><div className="stat-line" key={i}><span>{tr(labels[i])}</span><b>{tr(selected.values&&(i===0||selected.eligible)?num(selected.values[i])+['',' Мбіт/с',' Мбіт/с',' мс'][i]:'—')}</b></div>)}
        <small>{tr("Насиченіший колір означає вище місце. Сірий — недостатньо даних.")}</small>
      </div>
    </div>}
    <p className="muted">{tr(global?'Країни й території за наближеними межами Natural Earth.':city?'Міста України · радіус 10 км від центру. Межі міста можуть відрізнятися.':'Регіони України за межами geoBoundaries. Київ та Київська область обліковуються окремо.')} {tr("Мінімум")} {minimumTests} {tr("тестів для місця в рейтингу.")}</p>
    <Table key={key+mode+metric} cols={['№',global?'Країна':city?'Місто':'Регіон','↓ Мбіт/с','↑ Мбіт/с','Затримка, мс','Тестів']} rows={rows.map(r=>[r.rank??'—',r.name,...(r.eligible?r.values!.slice(1):['—','—','—']),r.values?.[0]??'—'])}/>
    <details><summary>{tr("Методика та джерела")}</summary>
      <p>{tr(quarterLabel(data.period))}{tr(". Середні значення комірок зважено за кількістю тестів. Територію визначено за центром комірки. Вибірка охоплює доступні геолоковані тести, її склад залежить від покриття джерела. Пропуски не означають відсутність інтернету.")}</p>
      <p>{tr("Розрахунки NetScope на основі")} <a href="https://github.com/teamookla/ookla-open-data" target="_blank" rel="noreferrer">Speedtest® by Ookla® Global Fixed and Mobile Network Performance Maps</a>,  <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>{tr(". Межі · Natural Earth, geoBoundaries, © OpenStreetMap contributors (ODbL).")}</p>
    </details>
  </>;
}
function ProviderPanel(){
 const {data,loading}=useFile<Place[]>('providers');
 return <>{data?<Providers places={data}/>:loading}<CommunityRanking/></>;
}
function UpdateState(){
  const tr=useTranslator();
 const {data}=useFile<{checked?:string;providers?:string;speed?:string}>('status');
 const stale=data?.checked&&Date.now()-Date.parse(data.checked)>26*3600000;
 const saved=/попередн|збережено|HTTP [45]/.test([data?.speed,data?.providers].join(' '));
 const uk=locale()==='uk-UA';
 const state=stale?(uk?'Затримка оновлення':'Update overdue'):saved?(uk?'Частково з архіву':'Partially cached'):(uk?'Перевірка актуальна':'Check up to date');
 const cleanProviders=data?.providers?.replace(/\s*\(HTTP \d+\)/g,'');
 return data?.checked?<p className="muted"><strong>{state}</strong> · {tr("Перевірено")} {new Date(data.checked).toLocaleString(locale())} · Ookla — {tr(data.speed)} · SpeedGeo — {tr(cleanProviders)}</p>:null;
}
export default function Analytics({profile,result,topic,initialSpeedData}:{topic:Topic;profile:Identity|null;result:SpeedResult|null;initialSpeedData?:Dataset|null}){
  const tr=useTranslator();
  const current=menu.find(([id])=>id===topic)!;
  return <><div className="hero"><div><h1>{tr(current[1])}</h1><p>{tr("Україна та світ · рейтинги швидкості, мережі й вебтехнології")}</p></div></div>
      {topic==='atlas'&&<BackboneAtlas/>}
      <Card className="detail-card stats-card">
        <div className="tele-row"><h2>{tr("Аналітика інтернету")}</h2>{(topic==='ukraine'||topic==='global')&&<span className="badge">Ookla Open Data</span>}</div>
        {topic==='providers'&&<div className="provider-update"><UpdateState/></div>}
        {topic==='compare'?<Comparison profile={profile} result={result}/>:topic==='providers'?<ProviderPanel/>:topic==='ukraine'||topic==='global'?<SpeedRanking key={topic} global={topic==='global'} initialSpeedData={initialSpeedData}/>:<Reference key={topic} topic={topic}/>}
      {['ukraine','global','compare'].includes(topic)&&<UpdateState/>}
      </Card>
    </>;
}

