'use client';
import {useTranslator} from './language';
import ServiceAtlas from './service-atlas';
import { useEffect,useState } from 'react';
import { RefreshCw,ArrowUpRight } from 'lucide-react';
import { api,displayDate,userMessage } from '@/lib/client';
import { bins,day,type OutageReport } from '@/lib/outage-data';
import { Card,Busy,Notice } from './ui';

export default function Outages({radarEnabled=false}:{radarEnabled?:boolean}={}) {
  const tr=useTranslator();
  const [report,set]=useState<OutageReport|null>(null);
  const [error,fail]=useState('');
  const [busy,loading]=useState(true);
  const [filter,pick]=useState('');
  const [version,reload]=useState(0);
  useEffect(()=>{
    const ac=new AbortController();
    loading(true);
    api<OutageReport>('outages',{cache:version?'reload':'default',signal:AbortSignal.any([ac.signal,AbortSignal.timeout(21000)])})
      .then(data=>{if(!ac.signal.aborted){set(data);fail('');}})
      .catch(e=>{if(!ac.signal.aborted)fail(userMessage(e));})
      .finally(()=>{if(!ac.signal.aborted)loading(false);});
    const timer=setTimeout(()=>reload(v=>v+1),125000);
    return ()=>{ac.abort();clearTimeout(timer);};
  },[version]);
  const rows=report?.feeds.filter(f=>!filter||filter===f.name).flatMap(f=>f.events.map(e=>({...e,name:f.name}))).sort((a,b)=>b.at-a.at) ?? [];
  const max=Math.max(1,...(report?.feeds.flatMap(f=>bins(f.events,report.at))??[]));
  return <>
    <div className="hero outage-hero"><div><h1>{tr("Збої сервісів")}</h1><p>{tr("Мапи сервісів і мереж · оновлення кожні дві хвилини")}</p></div>
      <button className="button" aria-label={tr("Оновити")} disabled={busy} onClick={()=>reload(v=>v+1)}><RefreshCw size={16}/>{tr("Оновити")}</button></div>
    <ServiceAtlas version={version} radarEnabled={radarEnabled}/>
    {busy&&!report&&<Busy/>}{error&&<Notice error>{tr(error)} {tr(report?'Показано попередні дані.':'')}</Notice>}
    {report&&<>
      <h2>{tr("Огляд за 7 календарних днів · UTC")}</h2><p className="muted">{tr("Дані отримано")} {displayDate(new Date(report.at).toISOString())}</p><div className="feed-grid">{report.feeds.map(f=><Card key={f.name} className="detail-card">
        <h2>{tr(f.name)}</h2>
        {!f.available?<Notice error>{tr("Джерело недоступне")}</Notice>:<>
          <p className="muted">{tr("Подій у стрічці за період ·")} <strong>{f.events.length}</strong></p>
          <div className="feed-bars">{bins(f.events,report.at).map((v,i)=><div key={i}>
            <strong>{tr(v)}</strong><i style={{height:2+v/max*86}}/><span>{tr(new Date(report.at-(6-i)*day).toISOString().slice(8,10))}</span>
          </div>)}</div>
        </>}
      </Card>)}</div>
      <p className="muted">{tr("Графіки показують початок подій за днями. IODA виявляє відхилення в мережах України. GitHub і Cloudflare публікують власні глобальні інциденти. Стрічки можуть містити лише останні записи.")}</p>
      <Card className="detail-card tele">
        <div className="segment">{['',...report.feeds.map(f=>f.name)].map(n=><button key={n} aria-pressed={filter===n} onClick={()=>pick(n)}>{tr(n||'Усі джерела')}</button>)}</div>
        {!rows.length && <Notice>{report.feeds.some(f=>(!filter||filter===f.name)&&!f.available)?'Недостатньо даних для висновку.':'У стрічці немає подій за період.'}</Notice>}
        {rows.map((e,i)=><a className="event-row" href={e.url} target="_blank" rel="noreferrer" key={e.url+e.at+i}>
          <span>{tr(e.name)}<small>{displayDate(new Date(e.at).toISOString())}</small></span>
          <strong>{tr(e.title)}</strong><span>{tr(e.state)} <ArrowUpRight size={14}/></span>
        </a>)}
      </Card>
    </>}
  </>;
}



