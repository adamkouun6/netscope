import {localized} from '@/lib/site';
import dynamic from 'next/dynamic';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Gauge,Activity,ChartColumn,Fingerprint,ArrowUpRight,Square,RotateCw} from 'lucide-react';
import {useTranslator,translate} from './language';
import {monitorDownload,monitorUpload} from '@/lib/monitor-speed';
import type {Identity} from '@/lib/contracts';

const HomeGlobe=dynamic(()=>import('./home-globe'),{ssr:false});
type Follow=(e:React.MouseEvent<HTMLAnchorElement>,path:string)=>void;

function Express({follow,monitorActive=false,stopMonitor}:{follow:Follow;monitorActive?:boolean;stopMonitor?:()=>void}){
  const tr=useTranslator();
  const active=useRef<AbortController|null>(null);
  const [phase,setPhase]=useState('');
  const [result,show]=useState<(number|null)[]>([]);
  useEffect(()=>{
    const stop=()=>{if(document.hidden)active.current?.abort()};
    document.addEventListener('visibilitychange',stop);
    return ()=>{document.removeEventListener('visibilitychange',stop);active.current?.abort();active.current=null};
  },[]);
  async function run(){
    if(active.current)return;
    if(monitorActive){
      if(!window.confirm(tr('Зараз триває фоновий моніторинг, який спотворить результат. Зупинити моніторинг і запустити експрес-тест?')))return;
      stopMonitor?.();
    }
    const controller=new AbortController();
    active.current=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(4300)]);
    show([]);setPhase('Завантаження');
    let down=null,up=null;
    try{
      down=await monitorDownload('cloud',signal);
      signal.throwIfAborted();
      setPhase('Віддача');
      up=await monitorUpload('cloud',signal);
    }catch{/* Incomplete transfers have no speed. */}
    finally{
      if(active.current===controller){
        active.current=null;setPhase('');
        if(!controller.signal.aborted)show([down,up]);
      }
    }
  }
  return <div className="tile express">
    <span className="row"><Gauge/><button type="button" className="express-go" onClick={()=>phase?active.current?.abort():void run()}>
      {phase?<Square/>:result.length?<RotateCw/>:null}{tr(phase?'Зупинити':result.length?'Повторити':'Запустити · 1,5 МіБ')}</button></span>
    <b>{tr('Експрес-тест')}</b>
    <small role="status">{phase?tr(phase)+'…':result.length?
      (result.every(v=>v==null)?tr('Недостатньо відповідей'):tr('Орієнтовно')+' '+result.map((v,i)=>(i?'↑ ':'↓ ')+(v==null?'—':v.toFixed(1))).join(' · ')+' '+tr('Мбіт/с')):
      'Cloudflare · 1,5 '+tr('МіБ')+' + '+tr('службовий трафік')}</small>
    {result.some(v=>v!=null)&&<small>{tr('Короткі передачі враховують затримку й можуть занижувати швидкість.')}</small>}
    <a className="full-test" href={localized('/speed',tr===translate)} onClick={e=>follow(e,'speed')}>{tr('Повний спідтест')} →</a>
  </div>
}

export function OverviewPanel({profile,city,children,facts,follow,details,monitorActive=false,stopMonitor}:{
  profile:Identity|null;city?:string|null;children:ReactNode;facts:ReactNode;follow:Follow;details:ReactNode;monitorActive?:boolean;stopMonitor?:()=>void;
}){
  const tr=useTranslator();
  return <>
    <h1>{tr('Мій IP, провайдер і мережа')}</h1>
    <div className="home-hero">
      <div className="home-map">
        <div data-nosnippet="" className="copyblock">{children}</div>
        <div className="globe-space"><HomeGlobe lat={profile?.lat} lon={profile?.lon} label={city} countryCode={profile?.countryCode}/></div>
      </div>
      {facts}
    </div>
    <div className="row heading"><h2>{tr('Швидкі перевірки')}</h2>
      <a className="link" href={localized('/outages',tr===translate)} onClick={e=>follow(e,'outages')}><Activity/>{tr('Збої сервісів')}</a>
    </div>
    <nav className="tiles" aria-label={tr('Швидкі інструменти')}>
      <Express key={profile?.ip} follow={follow} monitorActive={monitorActive} stopMonitor={stopMonitor}/>
      <a href={localized('/monitor',tr===translate)} className="tile" onClick={e=>follow(e,'monitor')}><span className="row"><ChartColumn/><ArrowUpRight/></span><b>{tr('Стабільність')}</b><small>{tr('Як змінюється затримка?')}</small></a>
      <a href={localized('/tools/privacy',tr===translate)} className="tile" onClick={e=>follow(e,'tools/privacy')}><span className="row"><Fingerprint/><ArrowUpRight/></span><b>{tr('Приватність і VPN')}</b><small>{tr('Адреси WebRTC та DNS')}</small></a>
    </nav>
    {details}
  </>
}
