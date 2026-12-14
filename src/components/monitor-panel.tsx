'use client';

import {useTranslator,locale} from './language';
import { useEffect, useRef, useState } from 'react';
import { Download, Play, Square } from 'lucide-react';
import { latencySample } from '@/lib/client';
import { nodes, type NodeId } from '@/lib/nodes';
import { interval, stats, type Point } from '@/lib/stability';
import { NodePicker } from './node-picker';
import { Card, Notice } from './ui';

const time = (n:number) => new Date(n).toLocaleTimeString(locale());
const ms = (n:number|null) => n === null ? '—' : n.toFixed(1) + ' мс';

function Chart({points,start,end}:{points:Point[];start:number;end:number}) {
  const tr=useTranslator();
  const peak = Math.max(50,...points.map(p=>Math.ceil((p.ms ?? 0)/50)*50));
  const x = (p:Point) => 8+884*(p.at-start)/Math.max(interval,end-start);
  const y = (p:Point) => 190-180*(p.ms ?? 0)/peak;
  const path = points.map((p,i) => p.ms === null ? '' :
    (points[i-1]?.ms != null && p.at-points[i-1].at < interval*1.6 ? 'L':'M') + x(p)+' '+y(p)).join(' ');
  return <div className="tele-chart">
    <div><span>{tr(peak)} {tr("мс")}</span><span>{tr("● HTTP-затримка")}　<b className="lost">{tr("× Невдача")}</b></span></div>
    <svg viewBox="0 0 900 205" role="img" aria-label={tr("Затримка за часом, пропуски показано розривами")}>
      {[10,55,100,145,190].map(a=><path key={a} d={'M0 '+a+'h900'} stroke="var(--border)" />)}
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.5"/>
      {points.map(p=><g key={p.at}><title>{tr(time(p.at))} · {tr(ms(p.ms))}</title>
        {p.ms === null ? <path d={'M'+(x(p)-4)+' 186l8 8m0 -8l-8 8'} stroke="currentColor" className="lost" strokeWidth="3"/> :
          <circle cx={x(p)} cy={y(p)} r={points.length>120?1.6:4} fill="var(--accent)"/>}</g>)}
    </svg>
    <div><span>{tr(time(start))}</span><span>{tr(time(end))}</span></div>
  </div>;
}

export default function MonitorPanel() {
  const tr=useTranslator();
  const [id,choose] = useState<NodeId>('cloud');
  const [minutes,duration] = useState(15);
  const [points,set] = useState<Point[]>([]);
  const [running,run] = useState(false);
  const [start,begin] = useState(0);
  const [elapsed,tick] = useState(0);
  const active = useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  const [awake,wake]=useState(false);
  const [wakeFailed,warning]=useState(false);
  useEffect(()=>{
    if(!running||!awake)return;
    let current:WakeLockSentinel|undefined,closed=false;
    async function acquire(){
      if(document.hidden||closed||current&&!current.released)return;
      try{
        const lock=await navigator.wakeLock.request('screen');
        if(closed)void lock.release();
        else {current=lock;warning(false)}
      }catch{warning(true)}
    }
    void acquire();
    document.addEventListener('visibilitychange',acquire);
    return ()=>{closed=true;document.removeEventListener('visibilitychange',acquire);void current?.release()};
  },[running,awake]);
  function stop() {
    active.current?.abort();
    active.current = null;
    run(false);
  }
  function launch() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const at = Date.now();
    const limit = minutes*60000;
    set([]); begin(at); tick(0); run(true);
    async function sample() {
      const stamp = Date.now();
      if (controller.signal.aborted || stamp-at >= limit) return;
      const value = await latencySample(controller.signal,id);
      if (!controller.signal.aborted) set(prev=>[...prev,{at:stamp,ms:value}]);
    }
    let worker:Worker|undefined;
    let poll:number|undefined;
    const fallback=()=>{
      worker?.terminate();
      if(!controller.signal.aborted&&poll===undefined)poll=window.setInterval(sample,interval);
    };
    try{
      worker=new Worker('/monitor-clock.js');
      worker.onmessage=sample;
      worker.onerror=fallback;
      worker.postMessage(interval);
    }catch{fallback()}
    const clock = window.setInterval(()=>{
      const delta = Date.now()-at;
      tick(Math.min(limit,delta));
      if (delta>=limit) stop();
    },1000);
    controller.signal.onabort=()=>{worker?.terminate();clearInterval(poll); clearInterval(clock);};
    void sample();
  }
  function save() {
    const rows = points.map(p=>[new Date(p.at).toISOString(),id,p.ms?.toFixed(2) ?? '',p.ms===null?'failed':'ok'].join(','));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([['utc,server,http_ms,status',...rows].join('\r\n')],{type:'text/csv'}));
    a.download='netscope-'+id+'-'+start+'.csv'; a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  const data = stats(points);
  const left = Math.ceil((minutes*60000-elapsed)/1000);
  const missed = Math.max(0,Math.ceil(elapsed/interval)-points.length);
  return <>
    <div className="hero"><div><h1>{tr("Стабільність з’єднання")}</h1><p>{tr("Один HTTPS-запит кожні 5 секунд. Залиште сторінку відкритою, поки триває тест.")}</p></div></div>
    <Card className="detail-card tele">
      <label className="check-label"><input type="checkbox" checked={awake} onChange={e=>wake(e.target.checked)}/> {tr('Не вимикати екран під час тесту')}</label>
      {awake&&wakeFailed&&<Notice>{tr('Утримання екрана недоступне')}</Notice>}
      <NodePicker monitor value={id} disabled={running} change={value=>{if(id!==value){choose(value);set([]);begin(0);}}}/>
      <div className="tele-row"><div className="segment" aria-label={tr("Тривалість")}>{[1,5,15,30,60].map(n=>
        <button key={n} disabled={running} aria-pressed={minutes===n} onClick={()=>duration(n)}>{tr(n)} {tr("хв")}</button>)}</div>
        <button className="button primary" onClick={running?stop:launch}>{running?<><Square size={15}/>{tr("Зупинити")}</>:<><Play size={15}/>{tr("Почати моніторинг")}</>}</button></div>
    </Card>
    <Card className="detail-card tele">
      <div className="tele-row"><h2>{tr(nodes[id])} · {tr(running?'залишилось '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):start?'Завершено':'Готово до запуску')}</h2>
        {!!points.length && <button className="button" onClick={save}><Download size={15}/>CSV</button>}</div>
      <div className="tele-stats">{[['Остання відповідь',ms(points.at(-1)?.ms ?? null)],['Медіана',ms(data.median)],['95-й перцентиль',ms(data.p95)],['Невдалі запити',data.failures+' / '+points.length]].map(([k,v])=><div key={k}>{tr(k)}<strong>{tr(v)}</strong></div>)}</div>
      {start>0 && <Chart points={points} start={start} end={start+Math.max(interval,elapsed,(points.at(-1)?.at ?? start)-start)}/>}
      {start>0 && missed>0 && !running && <Notice>{tr("Пропущено інтервалів:")} {tr(missed)}{tr(". Браузер міг призупинити таймер у фоні.")}</Notice>}
      {data.failures>0 && <p>{tr("Повторіть перевірку через кабель і звірте час невдалих запитів із картою збоїв.")} <a href="/outages">{tr("Карта збоїв")}</a></p>}
      {data.runs.length>0 && <><h3>{tr("Періоди невдалих запитів")}</h3>{data.runs.map(r=><p key={r.start}>{tr(time(r.start))} – {tr(time(r.end))} · {tr(r.count)} {tr("невдалих")}</p>)}</>}
      <p className="muted">{tr("Тайм-аут 1,8 с. Невдалий HTTP-запит може означати проблему з вузлом або маршрутом. Втрату IP-пакетів цей тест не вимірює. Збережіть CSV до перезавантаження сторінки.")}</p>
    </Card>
  </>;
}
