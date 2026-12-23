'use client';
import {IntelSources} from './intel-facts';
import {localized} from '@/lib/site';

import './home.css';
import './graphite.css';

import {reliability} from '@/lib/performance';
import {ukrainianCity,ukrainianRegion} from '@/lib/city-label';
import {Quality} from './quality';
import {SpeedGuide} from './speed-guide';
import {Guide} from './guide';
import {useLatency} from './use-latency';
import {useTranslator,setLanguage,restoreLanguage,syncTitle,translate} from './language';
import {menu,modes,calculators,toolAvailable,type Topic,type ToolMode,type CalculatorId} from './topics';
import {metadataFor,pages,pathFor,routeKey,setHref} from '@/lib/site';
import {Favorites} from './favorites';
import dynamic from 'next/dynamic';
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Radio, AudioLines, ChevronDown, Wifi, MapPin, Fingerprint, Server, ServerCog, Pin, PinOff, Menu, Star, ChevronRight, ChartColumn, Activity, ArrowRight, ArrowUpRight, Calculator, Check, Clipboard, Clock3, Copy,
  Eye, EyeOff, Gauge, Globe2, LayoutGrid, LocateFixed, Monitor, Network, Radar, RefreshCw, Router, Square,
  BookOpen, Info, Moon, Search, ShieldAlert, ShieldCheck, Sun, Terminal, Wrench, X,
} from 'lucide-react';
import type { DnsblResult, Identity, SpeedResult } from '@/lib/contracts';
import type { Dataset } from '@/lib/analytics';
import type { MonitorLiveState } from './monitor-panel';
import { api, clientDevice, displayDate, dnsblSummary, quickLatency, userMessage, type ClientDeviceInfo } from '@/lib/client';
import { IpMiniMap } from './ip-mini-map';

import { Busy, Card, IconBox, Notice } from './ui';

import {OverviewPanel} from './overview-panel';
import {TopNavigation} from './top-navigation';
function zoneName(zone:string){
  try{return new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone.replace('Europe/Kiev','Europe/Kyiv')}
  catch{return zone}
}
const Lab = dynamic(()=>import('./server-lab'),{loading:()=> <Busy/>});
const MonitorPanel = dynamic(() => import('./monitor-panel'), { loading: () => <Busy /> });
// Keep the initial panel in the static HTML. Only client navigation needs a fallback.
const Outages = dynamic(() => import('./outages'));
const Lookup = dynamic(() => import('./lookup-panel'), { loading: () => <Busy /> });
const Speed = dynamic(() => import('./speed-panel'), { loading: () => <Busy /> });
const Tools = dynamic(() => import('./tools-panel'), { loading: () => <Busy /> });
const Analytics = dynamic(() => import('./analytics'));
function InitialPanel({initial,children}:{initial:boolean;children:ReactNode}) {
  return initial ? children : <Suspense fallback={<Busy />}>{children}</Suspense>;
}
const Calc = dynamic(() => import('./calc-panel'), { loading: () => <Busy /> });

const tabs = [
  { id: 'overview', label: 'Мій IP', icon: LayoutGrid },
  { id: 'lookup', label: 'IP / Домен', icon: Search },
  { id: 'tools', label: 'Інструменти', icon: Wrench },
  { id: 'speed', label: 'Спідтест', icon: Gauge },
  { id:'servers',label:'Панель серверів',icon:ServerCog },
  { id:'admin',label:'Кабінет адміністратора',icon:ServerCog },
  { id:'partner',label:'Стати сервером NetScope',icon:Server },
  { id: 'monitor', label: 'Стабільність', icon: Activity },
  { id: 'outages', label: 'Збої', icon: ShieldAlert },
  { id: 'analytics', label: 'Аналітика', icon: ChartColumn },
  { id: 'calc', label: 'Калькулятори', icon: Calculator },
] as const;
type Tab = typeof tabs[number]['id'];
const groups = {
  tools: modes, calc: calculators,
  analytics: menu.map(([id,label,icon])=>({id,label,icon}))
};
const links = tabs.flatMap(({id,label,icon})=>[
  {path:String(id),label:String(label),icon},
  ...(id in groups ? groups[id as keyof typeof groups].map(child=>({path:id+'/'+child.id,label:child.label,icon:child.icon})):[])
]);
type Entry = typeof links[number];
type Probe = { ip: string | null; configured: boolean };
type Report = {
  version: number;
  generatedAt: string;
  connection: Identity | null;
  device: ClientDeviceInfo | null;
  latency: Awaited<ReturnType<typeof quickLatency>> | null;
  speed: SpeedResult | null;
  dnsbl: DnsblResult | null;
  publicAddresses?: { ipv4: string | null; ipv6: string | null };
};

async function familyProbe(url: string | null, family: 4 | 6): Promise<Probe> {
  if (!url) return { ip: null, configured: false };
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(2400) });
    const result = await response.json() as { ip?: string; family?: number };
    return { ip: response.ok && result.family === family ? result.ip ?? null : null, configured: true };
  } catch { return { ip: null, configured: true }; }
}

export function Dashboard({initial='overview', initialSpeedData=null}:{initial?:string; initialSpeedData?: Dataset | null}={}) {
  const [startTab,startKey]=initial.split('/');
  const tr=useTranslator();
  const [ready,setReady]=useState(false);
  const [requested, setTab] = useState<Tab>(tabs.find(t=>t.id===startTab)?.id??'overview');
  const [features,setFeatures]=useState({lab:false,admin:false,diagnostics:false,radar:false,dnsProbe:false,internetdb:false});
  const visible=(id:string)=>id==='servers'?features.lab:id==='admin'||id==='partner'?features.admin:true;
  const tab=visible(requested)?requested:'overview';
  useEffect(()=>{
    const controller=new AbortController();
    api<typeof features>('features',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])})
      .then(setFeatures).catch(()=>{}).finally(()=>{if(!controller.signal.aborted)setReady(true)});
    return ()=>controller.abort();
  },[]);
  const [topic,setTopic] = useState<Topic>(menu.find(m=>m[0]===startKey)?.[0]??'ukraine');
  const drawer = useRef<HTMLDialogElement>(null);
  const [expanded,setExpanded] = useState(false);
  const [pinned,setPinned]=useState(false);
  const [wide,setWide]=useState(false);
  const docked=pinned && wide;
  const [calc,setCalc]=useState<CalculatorId|undefined>(calculators.find(m=>m.id===startKey)?.id);
  const [storedStars,setStars] = useState<string[]>([]);
  const stars=storedStars.filter(visible);
  useEffect(()=>{
    try{
      setPinned(localStorage.getItem('netscope-docked')==='1');
      const saved=JSON.parse(localStorage.getItem('netscope-stars')??'null')??
        JSON.parse(localStorage.getItem('analytics-stars')??'[]').map((id:string)=>'analytics/'+id);
      if(Array.isArray(saved)) setStars([...new Set<string>(saved.filter(id=>links.some(item=>item.path===id)))]);
    }catch{}
  },[]);
  useEffect(()=>{
    const query=window.matchMedia('(min-width: 740px)');
    const sync=()=>setWide(query.matches);
    sync();
    query.addEventListener('change',sync);
    return ()=>query.removeEventListener('change',sync);
  },[]);
  function dock(next:boolean){
    drawer.current?.close();
    setExpanded(false);
    setPinned(next);
    try{localStorage.setItem('netscope-docked',next?'1':'0')}catch{}
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(next?'.dock-toggle':'.menu-trigger')?.focus({preventScroll:true}));
  }
  function pin(id:string){
    const next=stars.includes(id)?stars.filter(v=>v!==id):[...stars,id];
    saveOrder(next);
  }
  function saveOrder(next:string[]){
    setStars(next);
    try{localStorage.setItem('netscope-stars',JSON.stringify(next))}catch{}
  }
  function showMenu(){
    const panel=drawer.current;
    if(!panel)return;
    panel.showModal();
    setExpanded(true);
    panel.scrollTop=0;
    panel.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest'});
  }
  const [visited, setVisited] = useState(startTab==='monitor');
  const [monitorLive, setMonitorLive] = useState<MonitorLiveState>({ running: false, elapsed: 0, totalMinutes: 1, withSpeed: false, estimatedMiB: 0, node: 'Cloudflare', stop: () => {} });
  const handleMonitorState = useCallback((next: MonitorLiveState) => setMonitorLive(next), []);
  const [ipHidden, setIpHidden] = useState(false);
  const [blackTheme, setBlackTheme] = useState(false);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [loadError, setLoadError] = useState('');
  const needsIdentity = (t: Tab, top: Topic) => t === 'overview' || t === 'speed' || t === 'tools' || (t === 'analytics' && top === 'compare');
  const [loading, setLoading] = useState(() => needsIdentity(tabs.find(t=>t.id===startTab)?.id??'overview', menu.find(m=>m[0]===startKey)?.[0]??'ukraine'));
  const profileLoaded = useRef(false);
  const techTabsRef = useRef<HTMLDivElement>(null);
  const [graphicsChecked, setGraphicsChecked] = useState(false);
  const [device, setDevice] = useState<ClientDeviceInfo | null>(null);
  const [v4, setV4] = useState<Probe>({ ip: null, configured: false });
  const [v6, setV6] = useState<Probe>({ ip: null, configured: false });
  const [dnsbl,setDnsbl]=useState<DnsblResult|null>(null);
  const {latency,measuring,measure}=useLatency(tab==='overview');
  const [advanced,expand]=useState(false);
  const [techTab,setTechTab]=useState<'network'|'privacy'|'device'>('network');
  useEffect(()=>{try{expand(localStorage.getItem('netscope-advanced')==='1')}catch{}},[]);

  const [dnsblLoading, setDnsblLoading] = useState(false);
  const [dnsblError, setDnsblError] = useState('');
  const [speed, setSpeed] = useState<SpeedResult | null>(null);
  const [clipStatus, setClipStatus] = useState('');
  const [includeIp, setIncludeIp] = useState(false);
  const [reportMode, setReportMode] = useState<'json' | 'text' | 'support'>('support');
  const [reports,freeze]=useState<Record<'support'|'text'|'json',string[]>|null>(null);
  function openReport(){
    if (!profileLoaded.current) void load();
    const time=new Date().toISOString();
    const pair=(mode:'support'|'text'|'json')=>[false,true].map(flag=>buildReport(mode,flag,time));
    freeze({support:pair('support'),text:pair('text'),json:pair('json')});
    setClipStatus('');setReportMode('support');setIncludeIp(false);dialog.current?.showModal();
  }
  const preview=reports?.[reportMode][Number(includeIp)]??'';
  const [tool, setTool] = useState<ToolMode>(modes.find(m=>m.id===startKey)?.id??'ports');
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);

  const lastIp=useRef<string|null>(null);
  const [probing,setProbing]=useState(false);
  async function load() {
    profileLoaded.current = true;
    const latest = ++request.current;
    setClipStatus('');
    setLoading(true);
    setLoadError('');
    setIdentity(null);
    setV4({ip:null,configured:false});setV6({ip:null,configured:false});
    setDnsbl(null);setDnsblError('');setDnsblLoading(false);setProbing(false);
    try {
      const profile = await api<Identity>('identity');
      if (latest !== request.current) return;
      if(lastIp.current!==profile.ip&&lastIp.current!==null)setSpeed(null);
      lastIp.current=profile.ip;
      setIdentity(profile);setProbing(true);
      setLoading(false);
      const [result4, result6] = await Promise.all([familyProbe(profile.probes.v4, 4), familyProbe(profile.probes.v6, 6)]);
      if (latest !== request.current) return;
      if(lastIp.current!==null&&profile.scope!=='public'&&result4.ip&&ipv4&&result4.ip!==ipv4)setSpeed(null);
      setV4(result4);
      setV6(result6);setProbing(false);
    } catch (error) {
      if (latest === request.current) setLoadError(userMessage(error));
    } finally { if (latest === request.current) setLoading(false); }
  }

  useEffect(() => {
    function readTab() {
      document.documentElement.lang=/^\/en(?:\/|$)/.test(location.pathname)?'en':'uk';
      const fragment=location.hash.slice(1);
      if(fragment==='main')return;
      const keyFromUrl=links.some(l=>l.path===fragment)?fragment:routeKey(location.pathname)??'overview';
      const [hash,key]=keyFromUrl.split('/');
      if(fragment&&Object.hasOwn(pages,keyFromUrl))history.replaceState(history.state,'',localized(pathFor(keyFromUrl),document.documentElement.lang==='en'));
      drawer.current?.close();
      setTool(modes.find(m=>m.id===key)?.id??'ports');
      setCalc(calculators.find(m=>m.id===key)?.id);
      setTopic(menu.find(([id])=>id===key)?.[0]??'ukraine');
      const next = tabs.find(({ id }) => id === hash);
      if (hash === 'monitor') setVisited(true);

      setTab(next?.id ?? 'overview');
    }
    restoreLanguage();
    setBlackTheme(document.documentElement.dataset.theme === 'black');
    readTab();
    const idle = window.requestIdleCallback?.(() => setDevice(clientDevice()), { timeout: 900 });
    const deferred = idle === undefined ? window.setTimeout(() => setDevice(clientDevice()), 200) : undefined;
    window.addEventListener('hashchange', readTab);
      window.addEventListener('popstate', readTab);
      window.addEventListener('netscope-route', readTab);
    return () => {
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.clearTimeout(deferred);
      window.removeEventListener('hashchange', readTab);
      window.removeEventListener('popstate', readTab);
      window.removeEventListener('netscope-route', readTab);
      request.current++;
    };
  }, []);

  useEffect(() => {
    if (!profileLoaded.current && needsIdentity(tab, topic)) {
      void load();
    }
  }, [tab, topic]);

  function runTransition(update: () => void) {
    const doc = document;
    if (typeof doc.startViewTransition === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // A resize or a second transition may cancel the animation.
      void doc.startViewTransition(update).ready.catch(()=>{});
    } else {
      update();
    }
  }

  function toggleTheme() {
    const next = !blackTheme;
    runTransition(() => {
      document.documentElement.dataset.theme = next ? 'black' : 'light';
      setBlackTheme(next);
    });
    try { localStorage.setItem('netscope-theme', next ? 'black' : 'light'); } catch { /* session-only when storage is disabled */ }
  }

  function navigate(path:string){
    const href=localized(pathFor(path),tr===translate);
    if(href.startsWith('#')){location.hash=path;return}
    runTransition(() => {
      if(location.pathname+location.search+location.hash!==href)history.pushState(null,'',href);
      window.dispatchEvent(new Event('netscope-route'));
      window.scrollTo({top:0,behavior:'instant' as ScrollBehavior});
      requestAnimationFrame(()=>document.getElementById('main')?.focus({preventScroll:true}));
    });
  }
  function follow(event:React.MouseEvent<HTMLAnchorElement>,path:string){
    if(event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||event.button!==0)return;
    event.preventDefault();
    navigate(path);
  }
  function go(next:Tab,nextTool?:ToolMode){
    navigate(nextTool?next+'/'+nextTool:next);
  }


  async function checkOwnDnsbl() {
    if (!ipv4) return;
    const seq=request.current;
    setDnsblLoading(true);
    setDnsblError('');
    try {
      const hit=await api<DnsblResult>(`dnsbl?ip=${encodeURIComponent(ipv4)}`);
      if(seq===request.current)setDnsbl(hit);
    } catch (error) {
      if(seq===request.current)setDnsblError(userMessage(error));
    } finally {
      if(seq===request.current)setDnsblLoading(false);
    }
  }

  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setClipStatus(label); }
    catch { setClipStatus('Доступ до буфера обміну недоступний.'); }
  }

  const ipv4 = v4.ip || (identity?.family === 4 && identity.scope === 'public' ? identity.ip : null);
  const ipv6 = v6.ip || (identity?.family === 6 && identity.scope === 'public' ? identity.ip : null);
  const address = identity?.scope === 'public' ? identity.ip : ipv4 || ipv6;
  const cityLabel=tr===translate?identity?.city:ukrainianCity(identity);
  const countryLabel=tr!==translate&&identity?.countryCode==='UA'?'Україна':identity?.country;
  const locationLabel = [cityLabel, tr===translate?identity?.region:ukrainianRegion(identity), countryLabel].filter(Boolean).join(', ');
  const networkName = identity?.isp || identity?.organization;
  const timezoneMismatch = Boolean(identity?.timezone && device?.timezone && zoneName(identity.timezone) !== zoneName(device.timezone));
  const privacyWarnings = [
    ...(identity?.privacy.reasons || []),
    ...(timezoneMismatch ? [`Часовий пояс браузера (${device?.timezone}) відрізняється від IP (${identity?.timezone})`] : []),
  ];
  const hasPrivacyContext = identity?.scope === 'public';
  const privacyStatus = !hasPrivacyContext ? 'unknown' : privacyWarnings.length === 0 ? 'clean' : identity?.privacy.riskLevel === 'high' ? 'high' : 'warn';

  function buildReport(reportMode:string,includeIp:boolean,reportCreatedAt:string) {
    const unlinked=speed?.profileKnown===false;
    const confirmation=speed?.uploadConfirmation;
    const uploadProof=confirmation&&((tr===translate?'Upload confirmation':'Підтвердження віддачі')+' · '+(confirmation==='header'?'cf-meta-upload-bytes':confirmation==='body'?'JSON · bytes':'HTTP'));
    const warning=unlinked&&(tr===translate?'Network unknown at test start. Connection details describe the current network.':'На початку тесту мережа була невідома. Дані підключення стосуються поточної мережі.');
    if(reportMode==='support'){
      const en=tr===translate;
      const valid=speed?.external&&reliability(speed)!=='limited'?speed:null;
      return [
        en?'Hello, please check my internet connection.':'Добрий день! Прошу перевірити моє інтернет-з’єднання.',
        warning,
        valid&&uploadProof,
        identity?.observedAt&&displayDate(identity.observedAt),
        identity?.asn&&'AS'+identity.asn,
        networkName && tr('Провайдер')+' · '+networkName,
        includeIp&&address&&'IP · '+address,
        valid&&displayDate(valid.observedAt)+' · '+valid.node,
        valid&&'↓ '+valid.download.toFixed(1)+' / ↑ '+valid.upload.toFixed(1)+' '+tr('Мбіт/с'),
        valid?.minimum!=null&&(en?'Minimum ping':'Мінімальний пінг')+' · '+Math.round(valid.minimum)+' '+tr('мс'),
        valid?.idle!=null&&(en?'Median ping':'Медіанний пінг')+' · '+Math.round(valid.idle)+' '+tr('мс'),
        valid?.jitter!=null&&tr('Джитер')+' · '+Math.round(valid.jitter)+' '+tr('мс'),
        valid&&valid.downloadLatency!=null&&valid.uploadLatency!=null&&(en?'Latency under load':'Затримка під навантаженням')+' · '+Math.round(Math.max(valid.downloadLatency,valid.uploadLatency))+' '+tr('мс'),
        !valid&&latency?.ms!=null&&displayDate(latency.at)+' · '+tr('Затримка до NetScope')+' '+Math.round(latency.ms)+' '+tr('мс'),
        !valid&&(en?'No complete external speed test.':'Повного спідтесту із зовнішнім сервером немає.'),
        valid?.selection&&valid.selection.budgetMiB>0&&(en?'Server selection':'Вибір вузла')+' · '+((valid.selection.download+valid.selection.upload)/1048576).toFixed(1)+' '+tr('МіБ'),
        'NetScope'
      ].filter(Boolean).join('\n');
    }
    const connection = identity ? { ...identity, requestHeaders:{}, probes:{v4:null,v6:null},lat:null,lon:null,postal:null, ip: includeIp ? identity.ip : null, ptr: includeIp ? identity.ptr : null } : null;
    const data: Report = {
      version: 2,
      generatedAt: reportCreatedAt,
      connection,
      device:device?{...device,canvasHash:null}:null,
      latency,
      speed,
      dnsbl: includeIp ? dnsbl : null,
      ...(includeIp && { publicAddresses: { ipv4, ipv6 } }),
    };
    if (reportMode === 'json') return JSON.stringify(data, null, 2);
    return [
      `NetScope · ${displayDate(data.generatedAt)}`,
      `Вузол: ${identity?.node || 'невідомий'}`,
      ...(includeIp ? [`IPv4: ${ipv4 || '—'}`, `IPv6: ${ipv6 || '—'}`, `PTR: ${identity?.ptr || '—'}`] : []),
      `Провайдер / Мережа: ${networkName || 'невідомо'} (${identity?.asn ? `AS${identity.asn}` : 'ASN невідомий'})`,
      `Тип мережі: ${identity?.networkType || '—'}`,
      `Геолокація IP: ${locationLabel || '—'}${identity?.timezone ? ` · ${identity.timezone}` : ''}`,
      `Анонімність: ${privacyWarnings.length ? privacyWarnings.join('; ') : hasPrivacyContext ? 'Доступні джерела не показали ознак VPN/Proxy/Tor' : 'Немає даних про публічну адресу'}`,
      `Пристрій: ${device ? `${tr(device.browser)} (${tr(device.engine)}) / ${tr(device.os)} / ${device.resolution}` : '—'}`,
      ...(device?.gpuRenderer ? [`GPU: ${device.gpuRenderer}`] : []),
      ...(latency ? [`Затримка до NetScope: ${latency.ms === null ? 'недостатньо даних' : `${Math.round(latency.ms)} мс`} (${latency.count}/${latency.attempts})`] : []),
      ...(warning?[warning]:[]),
      ...(uploadProof?[uploadProof]:[]),
      ...(speed ? [`Спідтест (${speed.node}): ↓ ${speed.download.toFixed(1)} / ↑ ${speed.upload.toFixed(1)} Мбіт/с`] : []),
      ...(speed?.minimum!=null?[(tr===translate?'Minimum ping':'Мінімальний пінг')+' · '+speed.minimum.toFixed(1)+' '+tr('мс')]:[]),
      ...(speed?.idle!=null?[(tr===translate?'Median ping':'Медіанний пінг')+' · '+speed.idle.toFixed(1)+' '+tr('мс')]:[]),
      ...(speed?.selection?[(tr===translate?'Server selection':'Вибір вузла')+' · '+((speed.selection.download+speed.selection.upload)/1048576).toFixed(1)+' '+tr('МіБ')]:[]),
      ...(includeIp&&dnsbl ? ['DNSBL · '+dnsblSummary(dnsbl,tr===translate)] : []),
    ].map(tr).join('\n');
  }

  const activePath = tab==='analytics'?'analytics/'+topic:tab==='tools'?'tools/'+tool:tab==='calc'&&calc?'calc/'+calc:tab;
  useEffect(()=>{
    const key=routeKey(location.pathname);
    if(!key)return;
    const meta=metadataFor(key);
    const languages=meta.alternates.languages;
    meta.alternates.canonical=tr===translate?languages.en:languages.uk;
    for(const [language,url] of Object.entries(languages))setHref('link[hreflang="'+language+'"]',url);
    const title=tr(pages[key][0])+' · NetScope';

    setHref('link[rel="canonical"]',meta.alternates.canonical);
    document.querySelector('meta[property="og:url"]')?.setAttribute('content',meta.alternates.canonical);
    document.querySelector('meta[property="og:locale"]')?.setAttribute('content',tr===translate?'en_US':'uk_UA');
    for(const field of ['title','description'] as const){
      const content=field==='title'?title:tr(meta.description);
      document.querySelectorAll('meta[name="'+field+'"],meta[property="og:'+field+'"],meta[name="twitter:'+field+'"]').forEach(el=>el.setAttribute('content',content));
    }
    return syncTitle(title);
  },[activePath,tr]);
  const current=links.find(item=>item.path===activePath);
  function entry({path,label,icon:Icon}:Entry,handle?:ReactNode){
    const starred=stars.includes(path);
    const content=<><Icon size={18}/><span>{tr(label)}</span></>;
    return <div key={path} className="topic-link">
      {handle}
      <a href={localized(pathFor(path),tr===translate)} onClick={e=>follow(e,path)} aria-current={path===activePath?'page':undefined}>{content}</a>
      <button className="pin" aria-label={tr('Обране ·')+' '+tr(label)} title={tr(starred?'Прибрати з обраного':'Додати в обране')} aria-pressed={starred} onClick={()=>pin(path)}>
        <Star size={16} fill={starred?'currentColor':'none'}/>
      </button>
    </div>;
  }
  const navigation=<>
      <div className="side-heading">
        <button className="brand" aria-label={tr("Згорнути меню")} onClick={()=>docked?dock(false):drawer.current?.close()}>
          <span className="brand-icon"><Activity size={23} aria-hidden="true" /></span>
          <span>Net<span>Scope</span></span>
        </button>
        {wide&&<button className="button icon-button dock-toggle" aria-pressed={docked}
          title={tr(docked?'Відкріпити меню':'Закріпити меню')} aria-label={tr(docked?'Відкріпити меню':'Закріпити меню')}
          onClick={()=>dock(!docked)}>{docked?<PinOff size={18}/>:<Pin size={18}/>}</button>}
        {!docked&&<button className="button icon-button" aria-label={tr("Закрити меню")} onClick={()=>drawer.current?.close()}><X size={19}/></button>}
      </div>
      <nav aria-label={tr("Основна навігація")} onClick={event=>{
        if((event.target as Element).closest('a')){
          drawer.current?.close();
          window.scrollTo(0,0);
        }
      }}>
        {stars.length>0&&<Favorites items={stars} save={saveOrder}
          label={id=>tr(links.find(item=>item.path===id)!.label)}
          render={(id,handle)=>entry(links.find(item=>item.path===id)!,handle)}/>}
        <h2>{tr("Розділи")}</h2>
        {['overview','speed','monitor','outages','lookup','tools/privacy'].map(path=>{
          const item=links.find(l=>l.path===path)!;
          return entry({...item,label:path==='lookup'?'Перевірка IP та сайту':path==='tools/privacy'?'Приватність і VPN':item.label});
        })}
        <h2>{tr('Аналітика')}</h2>
        {links.filter(l=>l.path.startsWith('analytics/')).slice(0,4).map(l=>entry(l))}
        <details className="more-menu"><summary>{tr('Інша статистика')}</summary>
          {links.filter(l=>l.path.startsWith('analytics/')).slice(4).map(l=>entry(l))}
        </details>
        <details className="more-menu"><summary>{tr('Для фахівців')}</summary>
          {links.filter(l=>l.path.startsWith('tools/')&&l.path!=='tools/privacy'&&toolAvailable(l.path.slice(6),features)||l.path.startsWith('calc/')).map(l=>entry(l))}
        </details>
        {links.filter(l=>['servers','admin','partner'].includes(l.path)&&visible(l.path)).map(l=>entry(l))}

        <h2>{tr===translate?'Help':'Довідка'}</h2>
        <div className="topic-link"><a href={localized('/guide',tr===translate)}><BookOpen size={18}/>{tr===translate?'Network guide':'Мережевий посібник'}</a></div>
        <div className="topic-link"><a href={localized('/about',tr===translate)}><Info size={18}/>{tr===translate?'About us':'Про нас'}</a></div>
      </nav>
  </>;
  const metric=(value?:number|null)=>measuring?'…':value==null?'—':value.toLocaleString(tr===translate?'en-US':'uk-UA',{maximumFractionDigits:1})+' '+tr('мс');
  const copyLabel = clipStatus === 'IP скопійовано' ? 'IP скопійовано' : 'Копіювати IP';

  return <>
    <a href="#main" className="skip-link">{tr("Перейти до вмісту")}</a>
    <header className="site-header">
      <div className="header-inner">
        {docked?<div className="current-section"><ChevronRight size={16}/>{tr(current?.label)}</div>:<>
        <button className="brand menu-trigger" aria-label={tr("NetScope — відкрити меню")} aria-haspopup="dialog" aria-controls="navigation" aria-expanded={expanded} onClick={showMenu}>
          <Menu size={21} aria-hidden="true"/>
          <span className="brand-icon"><Activity size={23} aria-hidden="true" /></span>
          <span>Net<span>Scope</span></span>
        </button>
        <button className="current-section" onClick={showMenu} aria-haspopup="dialog">
          <ChevronRight size={16}/>{tr(current?.label)}
        </button>
        </>}
        {!docked&&<TopNavigation current={activePath} features={features} follow={follow}/>}
        <div className="header-actions">
        <button className="button language-switch" type="button" lang={tr===translate?'uk':'en'}
          title={tr===translate?'Українська':'English'} aria-label={tr===translate?'UA · Перейти на українську':'EN · Switch to English'}
          onClick={()=>runTransition(()=>{void setLanguage(tr===translate?'uk':'en')})}>{tr===translate?'UA':'EN'}</button>
        <button type="button" className="button icon-button theme-toggle" aria-label={tr("Чорна тема")} aria-pressed={blackTheme} title={tr(blackTheme ? 'Увімкнути світлу тему' : 'Увімкнути чорну тему')} onClick={toggleTheme}>
          {blackTheme ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </button>
        <button className="button header-report" aria-label={tr("Звіт")} onClick={openReport}>
          <Clipboard size={16} aria-hidden="true" /><span>{tr("Звіт")}</span>
        </button>
        </div>
      </div>
    </header>

    {monitorLive.running && tab !== 'monitor' && (
      <div className="monitor-live-bar" role="status" aria-live="polite">
        <div className="monitor-live-inner">
          <span className="monitor-live-dot" aria-hidden="true" />
          <span className="monitor-live-text">
            <strong>{tr('Фоновий моніторинг')}</strong> · {String(Math.floor(monitorLive.elapsed / 60000)).padStart(2, '0')}:{String(Math.floor((monitorLive.elapsed / 1000) % 60)).padStart(2, '0')} / {String(monitorLive.totalMinutes).padStart(2, '0')}:00
            {monitorLive.withSpeed && <> · ≈ {monitorLive.estimatedMiB} {tr('МіБ')}</>}
          </span>
          <div className="monitor-live-actions">
            <a className="button subtle" href={localized('/monitor', tr === translate)} onClick={e => follow(e, 'monitor')}>{tr('Відкрити')}</a>
            <button type="button" className="button primary" onClick={monitorLive.stop}><Square size={12} aria-hidden="true" /> {tr('Зупинити')}</button>
          </div>
        </div>
      </div>
    )}

    {docked?<aside id="navigation" className="side-nav docked" aria-label={tr("Меню NetScope")}>{navigation}</aside>:
    <dialog id="navigation" ref={drawer} className="side-nav" aria-label={tr("Меню NetScope")}
      onClose={()=>setExpanded(false)}
      onClick={event=>{if(event.target===event.currentTarget && event.clientX>=event.currentTarget.getBoundingClientRect().right)drawer.current?.close()}}>
      {navigation}
    </dialog>}
    <main id="main" data-section={tab} className="page" tabIndex={-1}>
      {!ready&&tab!==requested&&<Busy/>}
      {tab === 'overview' && (ready||tab===requested) && <>
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify({
          '@context':'https://schema.org','@graph':[
            {'@type':'Organization','@id':'https://netscope.org.uk/#org',name:'NetScope',url:'https://netscope.org.uk/',logo:'https://netscope.org.uk/icon/512'},
            {'@type':'WebSite','@id':'https://netscope.org.uk/#website',name:'NetScope',
              url:'https://netscope.org.uk'+(tr===translate?'/en':'/'),inLanguage:['uk','en'],publisher:{'@id':'https://netscope.org.uk/#org'}},
            {'@type':'WebApplication',name:'NetScope',url:'https://netscope.org.uk'+(tr===translate?'/en':'/'),
              applicationCategory:'UtilitiesApplication',operatingSystem:'Any',isAccessibleForFree:true,
              description:tr('Дізнайтеся свою публічну IP-адресу, провайдера, ASN і приблизне місцезнаходження. Перевірте швидкість та стан з’єднання.'),
              offers:{'@type':'Offer',price:'0',priceCurrency:'UAH'},publisher:{'@id':'https://netscope.org.uk/#org'}}
          ]
        })}}/>
        <section id="ns-home">
          <OverviewPanel profile={identity} city={cityLabel} follow={follow} monitorActive={monitorLive.running} stopMonitor={monitorLive.stop} facts={
            <div data-nosnippet="" className="facts" aria-live="polite">
              <div className="fact"><Radio/><div><small>{tr('Пінг')}</small><b>{metric(latency?.ms)}</b></div></div>
              <div className="fact"><AudioLines/><div><small>{tr('Джитер')}</small><b>{metric(latency?.jitter)}</b></div></div>
              <div className="fact"><Globe2/><div><small>{tr('Протокол')}</small><b>{ipv4&&ipv6?'IPv4 + IPv6':ipv4?'IPv4':ipv6?'IPv6':'—'}</b></div></div>
              <div className="fact"><Network/><div><small>{tr('Мережа')}</small><b>{identity?.asn?'AS'+identity.asn:'—'}</b></div></div>
            </div>
          } details={<>
            <div data-nosnippet="" className="network-info">
              <h2>{tr('Мережеві деталі')}</h2>
              <dl>
                <div><dt>IPv4</dt><dd>{ipHidden&&ipv4?'•••.•••.•••.•••':ipv4||tr(loading||probing?'Визначаємо…':v4.configured?'не вдалося перевірити':'Не перевірено')}</dd></div>
                <div><dt>IPv6</dt><dd>{ipHidden&&ipv6?'••••:••••:••••:••••':ipv6||tr(loading||probing?'Визначаємо…':v6.configured?'не вдалося перевірити':'Не перевірено')}</dd></div>
                <div><dt>PTR</dt><dd>{ipHidden&&identity?.ptr?'•••':identity?.ptr||tr('Не вказано або недоступне')}</dd></div>
                <div><dt>{tr('Часовий пояс')}</dt><dd>{identity?.timezone||'—'}</dd></div>
              </dl>
              <div className="row bottom">
                <span role="status">{tr('Затримка до NetScope')} · HTTP {latency&&' · '+latency.count+'/'+latency.attempts}
                  {latency&&!measuring&&latency.ms==null&&' · '+tr('Недостатньо відповідей')}</span>
                <button className="refresh" disabled={measuring} onClick={()=>void measure()}><RefreshCw className={measuring?'spin':''}/>{tr(measuring?'Вимірюємо…':'Повторити вимір')}</button>
              </div>
          <small>{tr('Локація за IP приблизна. Дуги на глобусі ілюстративні.')} {identity?.geoSource?.includes('DB-IP')&&<a className="inline-button" href="https://db-ip.com/">IP Geolocation by DB-IP</a>}{identity&&identity.intel&&<> · <IntelSources profile={identity} en={tr===translate}/></>}</small>
            </div>
          </>}>
            <div className={'online'+(address&&!loadError&&!loading?'':' pending')} role="status"><svg className="pulse" aria-hidden="true" viewBox="0 0 24 16" fill="none" stroke="currentColor"><path pathLength="1" d="M1 9H7L10 2L14 14L17 9H23"/></svg>
              {tr(loading?'Визначаємо…':loadError?'Не вдалося визначити IP':identity?.scope==='local'?'Локальний доступ':!address?'Адреса недоступна':identity?.privacy.isVpn?'Можливе використання VPN':identity?.privacy.isProxy?'Ознаки проксі':identity?.privacy.isTor?'Вихідний вузол Tor':identity?.privacy.isHosting?'Мережа дата-центру':'Публічна IP-адреса')}
            </div>
            <h2 className="label">{tr('Ваша IP-адреса')}</h2>
              <div className="row">
                {/* early-identity.tsx may paint the IP here before hydration */}
                <div suppressHydrationWarning className={'ip'+(loading?' skeleton':address&&address.length>15&&!ipHidden?' long':'')}>{ipHidden && (address || identity?.ip) ? '•••.•••.•••.•••' : (address||identity?.ip||'—')}</div>
                <button type="button" className="round copy" disabled={!address} aria-label={tr(copyLabel)} title={tr(copyLabel)} onClick={()=>address&&void copy(address,'IP скопійовано')}>
                  {clipStatus==='IP скопійовано'?<Check/>:<Copy/>}
                </button>
                <button type="button" className="round copy" disabled={!address} aria-pressed={ipHidden} aria-label={tr(ipHidden?'Показати IP':'Приховати IP')} title={tr(ipHidden?'Показати IP':'Приховати IP')} onClick={()=>setIpHidden(v=>!v)}>
                  {ipHidden?<EyeOff/>:<Eye/>}
                </button>
              </div>
              {clipStatus&&<small className="copy-alert">{tr(clipStatus)}</small>}
              <div className={loading?"row meta skeleton":"row meta"}>
                <span><MapPin/>{cityLabel&&"≈ "}{[cityLabel,countryLabel].filter(Boolean).join(', ')||tr('Локація невідома')}</span>
                <span><Wifi/>{networkName||tr('Провайдер невідомий')}</span>
              </div>

            <div className="row actions">
              {loadError?<button className="action" onClick={()=>void load()}>{tr('Спробувати ще раз')}</button>:
                <a href={localized('/speed',tr===translate)} className="action" onClick={e=>follow(e,'speed')}><Gauge/>{tr('Відкрити спідтест')}</a>}
                <button className="link" aria-expanded={advanced} aria-controls="technical" onClick={()=>{
                  const opening = !advanced;
                  expand(opening);
                  if(opening)requestAnimationFrame(()=>{
                    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                    document.getElementById('technical')?.scrollIntoView({block:'start',behavior:reduce?'instant':'smooth'});
                    techTabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({preventScroll:true});
                  });
                  try{localStorage.setItem('netscope-advanced',opening?'1':'0')}catch{}
                }}>{tr('Деталі')}<ChevronDown/></button>
              </div>

            <div data-nosnippet="" className="row report-actions">
              {identity&&<button onClick={openReport}><Clipboard/>{tr('Звіт для підтримки')}</button>}
              {!loadError&&<button disabled={loading} onClick={()=>{setClipStatus('');void load()}}><RefreshCw/>{tr('Оновити IP')}</button>}
              {loadError&&<span role="alert">{tr(loadError)}</span>}
            </div>
          </OverviewPanel>
        </section>
        {speed&&<Quality result={speed}/>}
        <div data-nosnippet="" id="technical" className="tech-collapse" data-open={advanced?'true':'false'} aria-hidden={!advanced}>
          <div className="tech-collapse-inner">
          {advanced&&<>
          <div ref={techTabsRef} className="segment tech-tabs" role="tablist" aria-label={tr("Технічні деталі")} onKeyDown={e=>{
            const order: ('network'|'privacy'|'device')[] = ['network','privacy','device'];
            const idx = order.indexOf(techTab);
            let nextIdx = -1;
            if(e.key==='ArrowRight') nextIdx = (idx + 1) % order.length;
            else if(e.key==='ArrowLeft') nextIdx = (idx + order.length - 1) % order.length;
            else if(e.key==='Home') nextIdx = 0;
            else if(e.key==='End') nextIdx = order.length - 1;
            if(nextIdx >= 0){
              e.preventDefault();
              setTechTab(order[nextIdx]);
              requestAnimationFrame(()=>techTabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus());
            }
          }}>
            <button type="button" id="tech-tab-network" role="tab" aria-selected={techTab==='network'} aria-controls="tech-panel" tabIndex={techTab==='network'?0:-1} onClick={()=>setTechTab('network')}>{tr('Мережа й мапа')}</button>
            <button type="button" id="tech-tab-privacy" role="tab" aria-selected={techTab==='privacy'} aria-controls="tech-panel" tabIndex={techTab==='privacy'?0:-1} onClick={()=>setTechTab('privacy')}>{tr('Приватність і VPN')}</button>
            <button type="button" id="tech-tab-device" role="tab" aria-selected={techTab==='device'} aria-controls="tech-panel" tabIndex={techTab==='device'?0:-1} onClick={()=>setTechTab('device')}>{tr('Мій пристрій')}</button>
          </div>
          <div id="tech-panel" role="tabpanel" aria-labelledby={'tech-tab-'+techTab} className="stack-grid tech-panel" key={techTab}>
            {techTab==='privacy'&&<Card className="detail-card">
              <div className="card-title">
                <IconBox icon={privacyStatus === 'clean' ? ShieldCheck : ShieldAlert} color={privacyStatus === 'clean' ? 'mint' : 'amber'} />
                <h2>{tr("Приватність і VPN")}</h2>
              </div>
              <div className="badge-row" style={{ marginTop: 12 }}>
                <span className={`badge ${privacyStatus === 'clean' ? 'badge-ok' : ''}`}>
                  {tr(privacyStatus === 'unknown' ? 'Немає даних про публічну адресу' : privacyStatus === 'clean' ? 'Ознак VPN, проксі або Tor не виявлено' : privacyStatus === 'high' ? 'Ознаки VPN / Proxy / Tor' : 'Додаткові ознаки підключення')}
                </span>
              </div><details className="more-menu"><summary>{tr("Деталі перевірки")}</summary><div className="badge-row">
                {hasPrivacyContext && identity && <>
                  <span className="badge">Tor: {tr(identity.privacy.isTor ? 'ознаки є' : 'ознак немає')}</span>
                  <span className="badge">VPN: {tr(identity.privacy.isVpn ? 'ознаки є' : 'ознак немає')}</span>
                  <span className="badge">Proxy: {tr(identity.privacy.isProxy ? 'ознаки є' : 'ознак немає')}</span>
                  <span className="badge">{tr("Хостинг:")} {tr(identity.privacy.isHosting ? 'ознаки є' : 'ознак немає')}</span>
                </>}
              </div>
              {privacyWarnings.length > 0 ? (
                <ul className="simple-list">
                  {privacyWarnings.map((reason) => <li key={reason}><span>{tr(reason)}</span></li>)}
                </ul>
              ) : hasPrivacyContext && (
                <p className="muted" style={{ marginTop: 12 }}>
                  {tr("Оцінка ґрунтується на даних про мережу та доступних списках анонімайзерів.")}
                </p>
              )}
              </details>
              <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <button className="button" type="button" onClick={() => go('tools', 'privacy')}>{tr("Перевірити витоки IP та DNS")}</button>
                <button className="button" type="button" disabled={dnsblLoading || !ipv4} onClick={() => void checkOwnDnsbl()}>
                  {tr(dnsblLoading ? 'Перевіряємо спам-бази…' : 'Перевірити IP у спам-базах')}
                </button>
              </div>
              {dnsblError && <Notice error>{tr(dnsblError)}</Notice>}
              {dnsbl && (
                <div className="tool-result">
                  <p className="result-meta">
                    {tr("Спам-бази для")} <strong>{dnsbl.ip}</strong>:{' '}
                    <span className={`badge ${dnsbl.listedCount > 0 ? 'badge-danger' : dnsbl.unavailable ? 'badge-warn' : 'badge-ok'}`}>
                      {dnsblSummary(dnsbl,tr===translate)}
                    </span>
                  </p>
                  {dnsbl.listedCount>0&&<p>{tr("Звірте причину з правилами списку. Якщо пошта не надсилається, передайте назву списку провайдеру.")}</p>}<div className="dnsbl-grid">
                    {dnsbl.items.map((item) => (
                      <div key={item.list} className={`dnsbl-item${item.listed ? ' listed' : !item.available ? ' unavailable' : ''}`}>
                        <code>{tr(item.list)}</code>
                        <span>{tr(item.listed ? `У базі (${item.code})` : item.available ? `Відсутня · ${item.ms} мс` : 'Недоступна')}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>}
            {techTab==='network'&&<Card className="detail-card">
              <div className="card-title"><IconBox icon={LocateFixed} color="violet" /><h2>{tr("Геолокація та мережеві деталі")}</h2></div>
              <dl className="facts-list">
                <div><dt>{tr('Номер мережі (ASN)')}</dt><dd>{identity?.asn?'AS'+identity.asn:'—'}</dd></div>
                <div><dt>{tr('Доменне ім’я IP (PTR)')}</dt><dd>{identity?.ptr||tr('Не вказано або недоступне')}</dd></div>
                <div><dt>{tr('Тип мережі')}</dt><dd>{identity?.networkType||'—'}</dd></div>

                <div><dt>{tr("Поштовий індекс")}</dt><dd>{identity?.postal || '—'}</dd></div>
                <div><dt>{tr("Часовий пояс")}</dt><dd>{tr([identity?.timezone, identity?.utcOffset].filter(Boolean).join(' ') || '—')}</dd></div>
                <div><dt>{tr("Валюта / Тел. код")}</dt><dd>{tr([identity?.currency, identity?.callingCode].filter(Boolean).join(' · ') || '—')}</dd></div>
                {identity?.organization&&identity.organization!==networkName&&<div><dt>{tr("Організація")}</dt><dd>{identity.organization}</dd></div>}
                <div><dt>{tr("Джерело даних")}</dt><dd>{identity?.geoSource || '—'}</dd></div>
              </dl>
              <IpMiniMap lat={identity?.lat ?? null} lon={identity?.lon ?? null} label={tr(locationLabel || address || '')} />
            </Card>}


          {techTab==='device'&&<Card className="detail-card">
            <div className="card-title"><IconBox icon={Monitor} color="blue" /><h2>{tr("Детальна інформація про браузер, пристрій і залізо")}</h2></div>
            {device && (
              <div className="two-col-facts">
                <dl className="facts-list">
                  <div><dt>{tr("Браузер / Рушій")}</dt><dd>{tr(device.browser)} ({tr(device.engine)})</dd></div>
                  <div><dt>{tr("Операційна система")}</dt><dd>{tr(device.os)} · {device.platform}</dd></div>
                  <div><dt>{tr("Екран / Вікно")}</dt><dd>{device.resolution} {tr("(вікно")} {device.viewport})</dd></div>
                  <div><dt>{tr("Масштаб / Глибина кольору")}</dt><dd>{device.pixelRatio}× · {device.colorDepth}{tr("-біт")}</dd></div>
                  <div><dt>{tr("Часовий пояс браузера")}</dt><dd>{device.timezone} ({device.utcOffset})</dd></div>
                  <div><dt>{tr("Мови браузера")}</dt><dd>{device.languages.join(', ') || '—'}</dd></div>
                </dl>
                <dl className="facts-list">
                  <div><dt>{tr("Процесор / Пам’ять")}</dt><dd>{tr(device.cores ? `${device.cores} логічних ядер` : '—')}{tr(device.memoryGb ? ` · ~${device.memoryGb} ГБ RAM` : '')}</dd></div>
                  <div><dt>{tr("Відеокарта (WebGL)")}</dt><dd>{graphicsChecked?tr(device.gpuRenderer || device.gpuVendor || 'Приховано браузером'):
                    <button className="button" onClick={()=>{setDevice(clientDevice(true));setGraphicsChecked(true)}}>
                      {tr===translate?'Check WebGL and Canvas':'Перевірити WebGL і Canvas'}
                    </button>}</dd></div>
                  <div><dt>{tr("Оцінка браузера, не тип мережі")}</dt><dd>{tr(device.connectionType || 'Не підтримується браузером')}</dd></div>
                  <div><dt>Cookies / DNT / Touch</dt><dd>{tr(device.cookiesEnabled ? 'Cookies: Так' : 'Cookies: Ні')} · DNT: {tr(device.doNotTrack)} · Touch: {device.touchPoints}</dd></div>
                  <div><dt>WebRTC / WebSocket</dt><dd>{device.webrtcSupported ? 'WebRTC ✓' : 'WebRTC ✕'} · {device.websocketSupported ? 'WebSocket ✓' : 'WebSocket ✕'}</dd></div>
                  <div><dt>{tr("Canvas-відбиток (FNV-1a)")}</dt><dd><code>{graphicsChecked?(device.canvasHash || '—'):(tr===translate?'Not checked':'Не перевірено')}</code></dd></div>
                </dl>
              </div>
            )}
          </Card>}

          {techTab==='device'&&identity && Object.keys(identity.requestHeaders).length > 0 && (
            <Card className="detail-card">
              <div className="card-title"><IconBox icon={Terminal} color="amber" /><h2>{tr("HTTP-заголовки вашого браузера")}</h2></div>
              <dl className="facts-list">
                {Object.entries(identity.requestHeaders).map(([name, value]) => (
                  <div key={name}>
                    <dt><code>{name}</code></dt>
                    <dd><code className="small-code">{value}</code></dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}
          </div>
          </>}
          </div>
        </div>
      </>}

      {tab === 'lookup' && <Lookup diagnostics={features.diagnostics} />}
      {tab === 'tools' && <Tools diagnostics={features.diagnostics} internetdb={features.internetdb} mode={tool} onMode={mode=>go('tools',mode)} publicAddress={address} privacy={{addresses:[address,ipv4,ipv6],location:identity?.scope==="public"?locationLabel:"",device,loading}} />}
      {(tab==='servers'||tab==='partner'||tab==='admin')&&<Lab canManage={features.admin} admin={tab==='admin'} key={tab} join={tab==='partner'}/>}
      {tab === 'speed' && <Speed lab={features.lab} admin={features.admin} profile={identity} profileLoading={loading} profileError={loadError} retryProfile={load} report={openReport} result={speed} onResult={setSpeed} monitorActive={monitorLive.running} stopMonitor={monitorLive.stop} follow={follow} />}
      {visited && <div hidden={tab !== 'monitor'}><MonitorPanel onStateChange={handleMonitorState} /></div>}
      {tab === 'outages' && <InitialPanel initial={startTab === tab}><Outages radarEnabled={features.radar} /></InitialPanel>}
      {tab === 'analytics' && <InitialPanel initial={startTab === tab}><Analytics topic={topic} profile={speed?.profileKnown===false?null:identity} result={speed} initialSpeedData={initialSpeedData} /></InitialPanel>}
      {tab === 'calc' && <Calc section={calc} initialIp={address} />}
      {tab==='speed'&&<SpeedGuide/>}
      <Guide page={activePath} follow={follow}/>
    </main>

    <footer className="site-footer">
      <div>
        <span className="footer-brand"><Activity size={17} aria-hidden="true" /> NetScope 3.2</span>
        <a href={localized('/',tr===translate)} onClick={e=>follow(e,'overview')}>{tr('Мій IP')}</a>
        <a href={localized('/monitor',tr===translate)} onClick={e=>follow(e,'monitor')}>{tr('Стабільність')}</a>
        <a href={localized('/stats/ukraine',tr===translate)} onClick={e=>follow(e,'analytics/ukraine')}>{tr('Швидкість в Україні')}</a>
        <a href={localized('/about',tr===translate)}>{tr===translate?'About us':'Про нас'}</a>
        <a href={localized('/guide',tr===translate)}>{tr===translate?'Network guide':'Мережевий посібник'}</a>
        <a href={tr===translate?'/en/privacy':'/privacy'}>{tr===translate?'Privacy':'Приватність'}</a>
        <a href={tr===translate?'/en/terms':'/terms'}>{tr===translate?'Terms of use':'Умови використання'}</a>
        <span>{tr(identity?.node || 'Мережевий аналізатор')}</span>
      </div>
    </footer>
    <span className="sr-only" role="status">{tr(clipStatus)}</span>
    <nav className="mobile-tabbar" aria-label={tr("Мобільна навігація")}>
      {([
        ['overview','Мій IP',LayoutGrid],
        ['speed','Спідтест',Gauge],
        ['outages','Збої',ShieldAlert],
        ['lookup','Пошук',Search],
      ] as const).map(([path,label,Icon])=>(
        <a key={path} href={localized(pathFor(path),tr===translate)} className={tab===path?'active':''}
          aria-current={tab===path?'page':undefined} onClick={e=>follow(e,path)}>
          <Icon size={19} aria-hidden="true"/><span>{tr(label)}</span>
        </a>
      ))}
      <button type="button" onClick={showMenu} aria-haspopup="dialog" aria-controls="navigation">
        <Menu size={19} aria-hidden="true"/><span>{tr('Меню')}</span>
      </button>
    </nav>

    <dialog ref={dialog} className="report-dialog" onClose={()=>{setIncludeIp(false);freeze(null)}}>
      <div className="dialog-head">
        <div><h2>{tr("Діагностичний звіт")}</h2><p className="muted">{tr("Перевірте дані перед копіюванням. Звіт містить провайдера, час і характеристики пристрою; IP вимкнено за замовчуванням.")}</p></div>
        <button className="button icon-button" aria-label={tr("Закрити звіт")} onClick={() => dialog.current?.close()}><X size={19} /></button>
      </div>
      <label className="check-label"><input type="checkbox" checked={includeIp} onChange={(event) => setIncludeIp(event.target.checked)} /> {tr(reportMode==='support'?'Включити IP-адресу':"Включити IP-адресу, PTR та результати DNSBL")}</label>
      <div className="segment" aria-label={tr("Формат звіту")}>
        <button aria-pressed={reportMode==='support'} onClick={()=>{setIncludeIp(false);setReportMode('support')}}>{tr('Для підтримки')}</button>
        <button aria-pressed={reportMode === 'text'} onClick={() => {if(reportMode==='support')setIncludeIp(false);setReportMode('text')}}>{tr("Текст")}</button>
        <button aria-pressed={reportMode === 'json'} onClick={() => {if(reportMode==='support')setIncludeIp(false);setReportMode('json')}}>JSON</button>
      </div>
      <pre className="report-preview" tabIndex={0}>{preview}</pre>
      <button className="button primary" onClick={() => void copy(preview, 'Звіт скопійовано')}><Copy size={17} /> {tr("Копіювати звіт")}</button>
      {clipStatus && <p className="muted clipboard-message" role="status">{tr(clipStatus)}</p>}
    </dialog>
  </>;
}





