'use client';

import {useTranslator,locale} from './language';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Download, Play, Square, Globe2, Timer, SlidersHorizontal, Maximize, Minimize } from 'lucide-react';
import { latencySample } from '@/lib/client';
import {beginMeasurement} from '@/lib/measuring';
import {monitorDownload,monitorUpload,trafficMiB} from '@/lib/monitor-speed';
import { endpoints, ids, nodes, type NodeId } from '@/lib/nodes';
import { interval, stats, variations, type Point } from '@/lib/stability';
import './monitor.css';
import { Notice } from './ui';

const time = (n:number) => new Date(n).toLocaleTimeString(locale());
const clock=(seconds:number)=>[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
const decimal=(n:number|null)=>n==null?'—':n.toLocaleString(locale(),{maximumFractionDigits:1,minimumFractionDigits:1});

function Chart({points,changes,start,elapsed,running,speed=false}:{
  points:Point[];changes:(number|null)[];start:number;elapsed:number;running:boolean;speed?:boolean
}){
  const tr=useTranslator();
  const [cursor,inspect]=useState<number|null>(null);
  const primary=points.map(p=>speed?p.down??null:p.ms);
  const secondary=speed?points.map(p=>p.up??null):changes;
  const max=Math.max(0,...primary.map(v=>v??0),...secondary.map(v=>v??0));
  const stepSize=speed&&max<40?4:40;
  const peak=Math.max(1,Math.ceil(max/stepSize))*stepSize;
  const span=Math.max(60000,Math.ceil(Math.max(elapsed,(points.at(-1)?.at??start)-start)/60000)*60000);
  const x=(p:Point)=>1000*(p.at-start)/span;
  const y=(v:number)=>200-200*v/peak;
  const line=(values:(number|null)[],step:boolean)=>values.map((v,i)=>{
    if(v===null)return '';
    const a=x(points[i]),b=y(v);
    if(values[i-1]==null||points[i].at-points[i-1].at>=interval*1.6)return 'M'+a+' '+b;
    return step?'H'+a+'V'+b:'L'+a+' '+b;
  }).join('');
  const selected=cursor===null?null:points[cursor];
  const unit=tr(speed?'Мбіт/с':'мс');
  const label=tr(speed?'Швидкість завантаження та віддачі':'Затримка за часом, пропуски показано розривами');
  const describe=(i:number)=>speed?'↓ '+decimal(primary[i])+' · ↑ '+decimal(secondary[i])+' '+unit:
    primary[i]===null?tr('Немає відповіді'):decimal(primary[i])+' '+unit+(secondary[i]===null?'':' · Δ '+decimal(secondary[i])+' '+unit);
  const last=points.at(-1);
  const rate=(field:'down'|'up')=>decimal((last?.[field]===undefined&&running?points.at(-2):last)?.[field]??null);
  return <>
    <div className="chrono-key">
      {speed?<><span>{tr('Завантаження')} <b>↓ {rate('down')} {unit}</b></span>
        <span>{tr('Віддача')} <b>↑ {rate('up')} {unit}</b></span>
        {points.some(p=>p.down===null||p.up===null)&&<span>{tr('Проба не завершилася')}</span>}</>:
        <><span>{tr('Затримка')}, {unit}</span><span>{tr('Зміна затримки')}, {unit}</span><span>{tr('Невдалі запити')}</span></>}
    </div>
    <div className="chrono-graph">
      {[0,1,2,3,4].map(i=><div className="chrono-rule" key={i} style={{top:i*25+'%'}}><span>{peak*(4-i)/4}</span></div>)}
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label={label}>
        <path d={line(primary,true)} stroke="var(--accent)" strokeWidth="2.5"/>
        <path d={line(secondary,speed)} stroke="var(--variation)" strokeWidth="1.8"/>
      </svg>
      {points.map((p,i)=><div className="chrono-point" key={p.at} style={{left:x(p)/10+'%'}}>
        {(speed?p.down===null||p.up===null:p.ms===null)&&<b className="chrono-fail">×</b>}
        {primary[i]!=null&&<i className={i===points.length-1?'latest':''} style={{top:y(primary[i])/2+'%'}}/>}
        {secondary[i]!=null&&<i className={speed&&i===points.length-1?'change latest':'change'} style={{top:y(secondary[i])/2+'%'}}/>}
      </div>)}
      {!points.length?<div className="chrono-empty"><Activity size={28}/>{tr(running?'Очікуємо відповідь':'Запустіть моніторинг, щоб побачити графік')}</div>:<>
        <div className="chrono-hit" role="slider" tabIndex={0} aria-label={label}
          aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={(cursor??points.length-1)+1}
          aria-valuetext={time((selected??last!).at)+' · '+describe(cursor??points.length-1)}
          onFocus={()=>inspect(points.length-1)} onBlur={()=>inspect(null)}
          onKeyDown={e=>{
            if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
              e.preventDefault();inspect(Math.min(points.length-1,Math.max(0,(cursor??points.length-1)+(e.key==='ArrowLeft'?-1:1))));
            }
          }}
          onPointerMove={e=>{
            const rect=e.currentTarget.getBoundingClientRect();
            const at=start+(e.clientX-rect.left)*span/rect.width;
            inspect(points.reduce((best,p,i)=>Math.abs(p.at-at)<Math.abs(points[best].at-at)?i:best,0));
          }} onPointerLeave={()=>inspect(null)}/>
        {selected&&<div className="chrono-cursor" style={{left:x(selected)/10+'%'}}>
          <output style={x(selected)>500?{right:6}:{left:6}}>{time(selected.at)}<br/>{describe(cursor!)}</output>
        </div>}
      </>}
    </div>
    <div className="chrono-axis">{[0,1,2,3,4].map(i=><span key={i} style={{left:i*25+'%'}}>{clock(i*span/4000)}</span>)}</div>
  </>;
}

export type MonitorLiveState = {
  running: boolean;
  elapsed: number;
  totalMinutes: number;
  withSpeed: boolean;
  estimatedMiB: number;
  node: string;
  stop: () => void;
};

export default function MonitorPanel({ onStateChange }: { onStateChange?: (state: MonitorLiveState) => void }) {
  const tr=useTranslator();
  const [id,choose] = useState<NodeId>('cloud');
  const [minutes,duration] = useState(1);
  const [withSpeed,includeSpeed]=useState(true);
  const [sessionSpeed,setSessionSpeed]=useState(true);
  const [points,set] = useState<Point[]>([]);
  const [running,run] = useState(false);
  useEffect(()=>running?beginMeasurement():undefined,[running]);
  const [expanded,showSettings]=useState(false);
  const board=useRef<HTMLDivElement>(null);
  const [wide,setWide]=useState(false);
  const fullLabel=tr(wide?'Вийти з повноекранного режиму':'На весь екран');
  function toggleScreen(){
    const el=board.current;
    if(!el)return;
    if(wide){
      if(document.fullscreenElement===el)void document.exitFullscreen().catch(()=>setWide(false));
      else setWide(false);
      return;
    }
    showSettings(false);
    // The fixed layout also fills the viewport on mobile browsers without fullscreen.
    setWide(true);
    if(document.fullscreenEnabled)void el.requestFullscreen().catch(()=>{});
  }
  useEffect(()=>{
    if(!wide)return;
    const el=board.current;
    const sync=()=>{if(document.fullscreenElement!==el)setWide(false)};
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!document.fullscreenElement)setWide(false);
    };
    document.addEventListener('fullscreenchange',sync);
    document.addEventListener('keydown',escape);
    if(!running)setWide(false);
    return ()=>{
      document.removeEventListener('fullscreenchange',sync);
      document.removeEventListener('keydown',escape);
      if(el&&document.fullscreenElement===el)void document.exitFullscreen().catch(()=>{});
    };
  },[wide,running]);
  const [start,begin] = useState(0);
  const [sessionMinutes,setSessionMinutes]=useState(minutes);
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
    if(active.current)tick(Math.min(sessionMinutes*60000,Date.now()-start));
    active.current?.abort();
    active.current = null;
    run(false);
  }
  function launch() {
    if (active.current) return;
    showSettings(false);
    const controller = new AbortController();
    active.current = controller;
    const at = Date.now();
    const limit = minutes*60000;
    setSessionSpeed(withSpeed);setSessionMinutes(minutes); set([]); begin(at); tick(0); run(true);
    let previous=-Infinity;
    async function sample() {
      const stamp = Date.now();
      if (controller.signal.aborted || stamp-at >= limit || stamp-previous<interval-250) return;
      previous=stamp;
      const value = await latencySample(controller.signal,id);
      if (controller.signal.aborted)return;
      set(prev=>[...prev,{at:stamp,ms:value}]);
      if(!withSpeed)return;
      // Leave a quiet period before the next latency sample.
      const deadline=Math.min(at+limit,stamp+interval-400);
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Math.max(0,deadline-Date.now()))]);
      for(const [field,probe] of [['down',monitorDownload],['up',monitorUpload]] as const){
        const rate=signal.aborted?null:await probe(id,signal).catch(()=>null);
        if(controller.signal.aborted)return;
        set(prev=>prev.map(p=>p.at===stamp?{...p,[field]:rate}:p));
      }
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
      if (delta>=limit) {controller.abort();active.current=null;run(false);}
    },1000);
    controller.signal.onabort=()=>{worker?.terminate();clearInterval(poll); clearInterval(clock);};
    void sample();
  }
  function save() {
    const rows = points.map(p=>[new Date(p.at).toISOString(),id,p.ms?.toFixed(2) ?? '',p.ms===null?'failed':'ok',p.down?.toFixed(2)??'',p.up?.toFixed(2)??''].join(','));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([['utc,server,http_ms,status,download_mbps,upload_mbps',...rows].join('\r\n')],{type:'text/csv'}));
    a.download='netscope-'+id+'-'+start+'.csv'; a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => {
    onStateChange?.({
      running,
      elapsed,
      totalMinutes: start ? sessionMinutes : minutes,
      withSpeed: start ? sessionSpeed : withSpeed,
      estimatedMiB: (start ? sessionSpeed : withSpeed) ? trafficMiB(start ? sessionMinutes : minutes) : 0,
      node: nodes[id],
      stop: () => stopRef.current(),
    });
  }, [running, elapsed, start, sessionMinutes, minutes, sessionSpeed, withSpeed, id, onStateChange]);
  useEffect(() => () => {
    onStateChange?.({ running: false, elapsed: 0, totalMinutes: 1, withSpeed: false, estimatedMiB: 0, node: nodes.cloud, stop: () => {} });
  }, [onStateChange]);

  const data=useMemo(()=>stats(points),[points]);
  const changes=useMemo(()=>variations(points),[points]);
  const deltas=changes.filter(n=>n!==null);
  const jitter=deltas.length?deltas.reduce((sum,n)=>sum+n,0)/deltas.length:null;
  const missed=Math.max(0,Math.ceil(elapsed/interval)-points.length);
  const total=start?sessionMinutes:minutes;
  const status=running?'Триває тест':!start?'Готово до запуску':elapsed>=total*60000?'Завершено':'Зупинено';
  const success=points.length?100*(points.length-data.failures)/points.length:null;
  const ms=(value:number|null)=>decimal(value)+' '+tr('мс');
  return <section className="chrono">
    <div className="hero"><div><h1>{tr('Стабільність з’єднання')}</h1>
      <p>{tr('Перевірка кожні 5 секунд. Залиште сторінку відкритою до завершення тесту.')}</p></div>
    </div>
    <div className="chrono-board" ref={board} data-running={running} data-wide={wide&&running}>
      <div className="chrono-head">
        <h2>{tr('Хронограф')}</h2>
        <div><b role="status" className={running?'active':''}>{tr(status)}</b>
        <time>{clock(Math.floor(elapsed/1000))} / {clock(total*60)}</time></div>
        {running&&<div className="chrono-actions">
          {!wide&&<button className="button" aria-label={tr('Налаштування')} title={tr('Налаштування')}
            aria-controls="chrono-settings" aria-expanded={expanded} onClick={()=>showSettings(!expanded)}>
            <SlidersHorizontal size={16}/><span>{tr('Налаштування')}</span>
          </button>}
          <button className="button chrono-full" aria-label={fullLabel} title={fullLabel} onClick={toggleScreen}>
            {wide?<Minimize size={17}/>:<Maximize size={17}/>}
            {!wide&&<span>{fullLabel}</span>}
          </button>
          <button className="button primary" onClick={stop}><Square size={14}/>{tr('Зупинити')}</button>
        </div>}
      </div>
      <div id="chrono-settings" hidden={running&&!expanded}>
        <div className="chrono-controls">
          <label><Globe2 size={16}/><span className="sr-only">{tr('Сервер вимірювання')}</span>
            <select value={id} disabled={running} onChange={e=>{
              choose(e.target.value as NodeId);set([]);begin(0);tick(0);
            }}>{ids.filter(node=>node!=='local').map(node=><option key={node} value={node}>{tr(nodes[node])}</option>)}</select>
          </label>
          <div><Timer size={16}/>
            <div className="chrono-length" role="group" aria-label={tr(start&&!running?'Тривалість наступного тесту':'Тривалість')}>{[1,5,15,30,60].map(n=>
              <button key={n} disabled={running} aria-pressed={minutes===n} onClick={()=>{
                duration(n);
                if(n>=15)includeSpeed(false);
              }}>{n} {tr('хв')}</button>)}</div>
          </div>
          {!running&&<button className="button primary" onClick={launch}><Play size={15}/>{tr('Почати моніторинг')}</button>}
        </div>
        <div className="chrono-options">
          <label><input type="checkbox" checked={withSpeed} disabled={running} onChange={e=>includeSpeed(e.target.checked)}/>
            {tr('Вимірювати швидкість')} {withSpeed&&<small title={tr('Орієнтовний трафік')}>≈ {trafficMiB(minutes)} {tr('МіБ')}</small>}</label>
          <label><input type="checkbox" checked={awake} onChange={e=>wake(e.target.checked)}/> {tr('Не вимикати екран під час тесту')}</label>
          <span>{tr('Пряме з’єднання з')} {new URL(endpoints(id)!.echo).hostname} {tr('після запуску. Вузол бачить вашу IP-адресу.')}</span>
        </div>
      </div>
      {running&&awake&&wakeFailed&&<Notice>{tr('Утримання екрана недоступне')}</Notice>}
      <dl className="chrono-metrics">
        <div><dt>{tr('Затримка')}</dt><dd>{decimal(points.at(-1)?.ms??null)} <small>{tr('мс')}</small></dd></div>
        <div title={tr('Джитер — середня абсолютна різниця між сусідніми вимірами затримки.')}><dt>{tr('Джитер')}</dt><dd>{decimal(jitter)} <small>{tr('мс')}</small></dd></div>
        <div><dt>{tr('Невдалі запити')}</dt><dd className={data.failures?'chrono-bad':''}>{data.failures} <small>/ {points.length}</small></dd></div>
        <div><dt>{tr('Успішні запити')}</dt><dd>{decimal(success)}<small> %</small></dd></div>
      </dl>
      {(start?sessionSpeed:withSpeed)&&<div className="chrono-speed">
        <Chart key={start} points={points} changes={changes} start={start} elapsed={elapsed} running={running} speed/>
      </div>}
      <Chart key={start} points={points} changes={changes} start={start} elapsed={elapsed} running={running}/>
      <div className="chrono-progress" aria-hidden="true">
        {Array.from({length:total},(_,i)=><span key={i}><i style={{width:Math.max(0,Math.min(1,elapsed/60000-i))*100+'%'}}/></span>)}
      </div>
      <div className="chrono-foot">
        <span>{tr('Медіана')} <b>{ms(data.median)}</b></span>
        <span>{tr('95-й перцентиль')} <b>{ms(data.p95)}</b></span>
        <button className="button" disabled={!points.length} onClick={save}><Download size={15}/> CSV</button>
      </div>
    </div>
    {start>0&&missed>0&&!running&&<Notice>{tr('Пропущено інтервалів:')} {missed}{tr('. Браузер міг призупинити таймер у фоні.')}</Notice>}
    {data.failures>0&&<div className="chrono-runs"><h3>{tr('Періоди невдалих запитів')}</h3>
      {data.runs.map(r=><p key={r.start}>{time(r.start)} – {time(r.end)} · {r.count} {tr('невдалих')}</p>)}
      <a href="/outages">{tr('Карта збоїв')}</a></div>}
    {(start?sessionSpeed:withSpeed)&&<p className="muted">{tr('Короткі проби показують швидкість передачі з урахуванням затримки. Для оцінки максимальної швидкості запустіть спідтест.')} <a href="/speed">{tr('Тест швидкості')}</a></p>}
    <p className="muted">{tr('Тайм-аут 1,8 с. Невдалий HTTP-запит може означати проблему з вузлом або маршрутом. Втрату IP-пакетів цей тест не вимірює. Збережіть CSV до перезавантаження сторінки.')}</p>
  </section>;
}
