'use client';

import {useTranslator,locale,translate} from './language';
import { useEffect, useRef, useState } from 'react';
import { Play,SlidersHorizontal,Globe,Wifi,History,Square,ChevronDown,X,Trash2 } from 'lucide-react';
import {Insights,Trends} from './speed-insights';
import {runSpeedV2} from '@/lib/speed-v2';
import {beginMeasurement} from '@/lib/measuring';
import {initialBudget,modes} from '@/lib/performance';
import {ids,nodes} from '@/lib/nodes';
import type {SpeedMode} from '@/lib/contracts';
import {compareNodes} from '@/lib/client';
import {selectionBudget} from '@/lib/node-selection';
import {Comparison} from './comparison';
import type { Identity,SpeedResult } from '@/lib/contracts';
import { displayDate, userMessage, type SpeedProgress } from '@/lib/client';
import { NodePicker } from './node-picker';
import type { NodeId } from '@/lib/nodes';
import { Busy, Card, Notice } from './ui';

type Plan='auto'|'eco'|'adaptive'|'pro';
const plans:Plan[]=['auto','eco','adaptive','pro'];
const planNames:Record<Plan,string>={auto:'Авто',eco:'Економний · 16 МіБ',adaptive:'Повний · 10 с',pro:'Тривалий · 20 с'};
const HISTORY_KEY = 'netscope:speed-history';
// Mobile data or Data Saver: the automatic plan switches to the 16 MiB test.
function lowData(){
  const connection=typeof navigator==='undefined'?undefined:(navigator as Navigator & {connection?:{saveData?:boolean;type?:string}}).connection;
  return !!(connection?.saveData||connection?.type==='cellular');
}
// Reuse the last automatic pick for a while: repeat tests skip the probes.
let lastPick:{id:NodeId;at:number;key:string}|null=null;
const pickTtl=15*60_000;
// Auto never exceeds 1 GiB per test (≈512 MiB per direction, enough for ~10 s at 400 Mbit/s).
const autoCap=1024;
let budgetConfirmed=false;

import {SpeedDial} from './speed-dial';
import {Quality,assess,headline,roughlyEnough} from './quality';

import {localized} from '@/lib/site';

export default function SpeedPanel({ launch=false,lab,admin,profile,profileLoading,profileError,retryProfile,report,result, onResult, monitorActive=false, stopMonitor, follow }: { profileLoading:boolean;profileError:string;retryProfile:()=>void;report:()=>void;launch?:boolean;lab:boolean;admin:boolean;profile:Identity|null;result: SpeedResult | null; onResult: (result: SpeedResult | null) => void; monitorActive?: boolean; stopMonitor?: () => void; follow?: (e:React.MouseEvent<HTMLAnchorElement>, path:string)=>void }) {
  const tr=useTranslator();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SpeedProgress>({ stage: 0, currentMbps: 0, samples: [] });
  const [error, setError] = useState('');
  const [history, setHistory] = useState<SpeedResult[]>([]);
  const [historyLimit, setHistoryLimit] = useState(50);
  const [v3,setV3]=useState(!result||result.version===3);
  const [automatic,setAutomatic]=useState(true);
  const [autoPlan,setAutoPlan]=useState(true);
  const [mode,setMode]=useState<SpeedMode>('adaptive');
  const [streams,selectStreams]=useState(result?.dynamic?0:result?.streams??0);
  const [budget,setBudget]=useState<number>(autoCap);
  const [picking,pick]=useState(false);
  const [times,rank]=useState<Awaited<ReturnType<typeof compareNodes>>>([]);
  const eco=v3&&mode==='eco';
  const comparisonLimit=selectionBudget(eco);
  const probes=useRef({download:0,upload:0,budgetMiB:0});
  const [usage,setUsage]=useState(0);
  const en=tr===translate;
  const pickKey=(lowMode:boolean)=>(profile?.ip??'')+'|'+(profile?.asn??'')+'|'+lowMode;
  async function choose(signal:AbortSignal,quick=false){
    rank([]);
    const tally=probes.current;
    tally.budgetMiB+=selectionBudget(eco,undefined,quick);
    const results=await compareNodes(signal,{location:profile,eco,quick},tally).finally(()=>setUsage((tally.download+tally.upload)/1048576));
    if(results[0]?.ms==null)throw Error('Вузол не відповідає. Виберіть інший сервер.');
    rank(results);
    setServer(results[0].id);
    lastPick={id:results[0].id,at:Date.now(),key:pickKey(eco)};
    return results[0].id;
  }
  async function auto(){
    if(activeTest.current)return;
    if (monitorActive) {
      if (!window.confirm(tr('Зараз триває фоновий моніторинг. Зупинити його перед порівнянням серверів?'))) return;
      stopMonitor?.();
    }
    const controller=new AbortController();
    activeTest.current=controller;
    pick(true);setError('');rank([]);
    try{
      await choose(controller.signal);
      setAutomatic(false);onResult(null);
    }catch(e){if(!controller.signal.aborted)setError(userMessage(e))}
    finally{pick(false);activeTest.current=null}
  }
  const [server, setServer] = useState<NodeId>(result&&ids.includes(result.serverId)&&(result.serverId!=='local'||lab)?result.serverId:ids.includes('kyiv')?'kyiv':'cloud');
  const activeTest = useRef<AbortController | null>(null);

  useEffect(() => {
    if(lowData()){
      setMode('eco');setBudget(modes.eco.cap);
    }
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') as SpeedResult[];
      if (Array.isArray(saved)) setHistory(saved.filter(item => item && typeof item.node === 'string' && typeof item.observedAt === 'string' && Number.isFinite(item.download) && Number.isFinite(item.upload)).slice(0, 500));
    } catch { /* ignore */ }
    return () => activeTest.current?.abort();
  }, []);

  // Wait for mobile data preferences before consuming the home page click.
  const [ready,setReady]=useState(false);
  const started=useRef(false);
  useEffect(()=>{setReady(true)},[]);
  useEffect(()=>{
    if(!launch||!ready||started.current)return;
    started.current=true;
    void start();
  },[launch,ready]);

  async function start() {
    if (activeTest.current) return;
    if (monitorActive) {
      if (!window.confirm(tr('Зараз триває фоновий моніторинг, який спотворить результат. Зупинити моніторинг і почати спідтест?'))) return;
      stopMonitor?.();
    }
    if (!autoPlan && !budgetConfirmed && server!=='local' && budget>autoCap && !window.confirm(tr('Тест може використати до')+' '+(budget===2560?tr('2,5 ГіБ'):budget+' '+tr('МіБ'))+'. '+tr('Продовжити?'))) return;
    if (!autoPlan && budget>autoCap) budgetConfirmed=true;
    let runMode=mode,runBudget=budget;
    if(autoPlan&&mode!=='eco'&&lowData()){runMode='eco';runBudget=modes.eco.cap;setMode('eco');setBudget(runBudget)}
    const controller = new AbortController();
    activeTest.current = controller;
    setRunning(true);
    setError('');
    setProgress({ stage: 0, currentMbps: 0, samples: [] });
    onResult(null);
    try {
      let target=server;
      if(automatic){
        if(lastPick&&Date.now()-lastPick.at<pickTtl&&ids.includes(lastPick.id)&&lastPick.key===pickKey(runMode==='eco')){
          target=lastPick.id;setServer(target);
        }else{
          pick(true);
          target=await choose(controller.signal,true);
          pick(false);
        }
      }
      const measured = await runSpeedV2(setProgress, controller.signal, runMode,target,streams,runBudget,undefined,v3);
      if (controller.signal.aborted) return;
      measured.profileKnown=!!profile&&!profileLoading&&!profileError;
      measured.budgetMiB=cap;
      measured.selection={...probes.current};
      probes.current={download:0,upload:0,budgetMiB:0};
      setUsage(0);
      onResult(measured);
      const next = [measured, ...history].map((r,i)=>i<4?r:{...r,stages:undefined}).slice(0, 500);
      setHistory(next);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    } catch (failure) {
      lastPick=null;
      if (!controller.signal.aborted) setError(userMessage(failure));
    } finally {
      controller.abort();
      activeTest.current = null;
      pick(false);setRunning(false);
    }
  }

  function clearHistory() {
    setHistory([]);
    try { localStorage.removeItem(HISTORY_KEY); } catch { /* ignore */ }
  }

  const number = (value?: number | null, digits = 0) => value == null ? '—' : new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(value);
  const delta = (value: number | null) => result?.idle != null && value != null ? `${value - result.idle >= 0 ? '+' : '−'}${number(Math.abs(value - result.idle))} мс` : 'Недостатньо вимірів';

  const [panel,open]=useState<'settings'|'history'|'details'>('settings');
  const dialog=useRef<HTMLDialogElement>(null);
  function reveal(next:typeof panel){
    open(next);
    dialog.current?.showModal();
    dialog.current?.scrollTo(0,0);
  }
  const phase=picking?1:running?progress.stage+2:0;
  const busy=running||picking;
  useEffect(()=>busy?beginMeasurement():undefined,[busy]);
  const finished=result&&!busy?result:null;
  const quality=finished?assess(finished):null;
  const cap=server==='local'?Math.min(32,budget):budget;
  const title=finished?'Тест завершено':['Тест швидкості','Вибираємо сервер','Перевіряємо затримку','Завантаження','Віддача'][phase];
  const loadedRise = finished && finished.idle != null
    ? Math.max((finished.downloadLatency ?? finished.idle) - finished.idle, (finished.uploadLatency ?? finished.idle) - finished.idle)
    : 0;
  const unstable = Boolean(finished && (loadedRise > 60 || (finished.jitter != null && finished.jitter > 15)));
  const capText = cap===2560?tr('2,5 ГіБ'):cap+' '+tr('МіБ');
  const plan:Plan=autoPlan?'auto':mode as Plan;
  function choosePlan(next:Plan){
    const target:SpeedMode=next==='auto'?(lowData()?'eco':'adaptive'):next;
    setAutoPlan(next==='auto');setMode(target);setBudget(next==='auto'&&target!=='eco'?autoCap:initialBudget(target));rank([]);onResult(null);
    if(target==='eco'){setV3(true);selectStreams(server==='local'?3:0)}
  }
  const summary=(mode==='eco'
    ?(en?'Economy · up to 16 MiB':'Економний · до 16 МіБ')
    :(en?'≈'+modes[mode].seconds+' s per direction':'≈'+modes[mode].seconds+' с на кожен напрямок')+' · '+tr('до')+' '+(cap===1024?(en?'1 GiB':'1 ГіБ'):capText))
    +(server==='local'?'':' · '+(automatic?(en?'servers see your IP':'сервери бачать IP'):(en?'server sees your IP':'сервер бачить IP')));
  return <>
    <section className="speed-hero meter" data-phase={phase}>
      <button className="meter-gear" aria-label={tr('Налаштування')} disabled={busy} onClick={()=>reveal('settings')}><SlidersHorizontal size={19}/></button>
      <h1 aria-live="polite">{!busy&&!finished?(en?'Internet speed test':'Тест швидкості інтернету'):tr(title)}</h1>
      <div className="muted">{finished?tr(finished.node):phase===1?(en?'Choosing the nearest server…':'Шукаємо найближчий сервер…'):busy?tr(nodes[server]):summary}</div>
      <div className={finished?'meter-face':'meter-face fiber'}>
        {!finished&&<SpeedDial progress={progress} phase={phase}/>}
        {!busy&&!finished&&<button className="meter-start" aria-label={en?'Start speed test':'Почати тест швидкості'} onClick={start}>
          <Play size={26}/><b>{en?'Start':'Почати'}</b>{' '}<span>{en?'speed test':'тест швидкості'}</span>
        </button>}
        {finished&&<div data-nosnippet="" className="meter-end" role="status">
          <div className="meter-pair">
            {[finished.download,finished.upload].map((v,i)=><div key={i}><span>{i?'↑ ':'↓ '}{tr(i?'Віддача':'Завантаження')}</span><b>{number(v,1)}</b><small>{tr('Мбіт/с')}</small></div>)}
          </div>
          <div className="meter-lat"><span>{finished.minimum!=null?(en?'Min ping':'Мін. пінг'):tr('Пінг')} <b>{number(finished.minimum??finished.idle,1)} {tr('мс')}</b></span><span>{tr('Джитер')} <b>{number(finished.jitter,1)} {tr('мс')}</b></span></div>
          <p className={(quality&&quality.summary==='good')||(!quality&&finished.external&&!finished.interrupted&&roughlyEnough(finished))?'good':'muted'}>
            {quality
              ? tr(headline(quality))
              : finished.external&&!finished.interrupted&&finished.download>0
                ? tr(roughlyEnough(finished)
                    ? '✓ Орієнтовна оцінка: вистачить для 4K і відеодзвінків'
                    : 'Орієнтовна оцінка. Для точної оцінки під навантаженням запустіть «Повний» тест.')
                : tr('Бракує вимірів. Повторіть повний тест.')}
          </p>
        </div>}
      </div>
      <div className="meter-actions">
        {busy?<button className="button" onClick={()=>activeTest.current?.abort()}><Square size={13}/>{tr('Зупинити тест')}</button>:<>
        {!finished?(autoPlan?(mode!=='eco'&&<button className="button mode-shortcut" onClick={()=>choosePlan('eco')}>{en?'Mobile data? Economy test · 16 MiB':'Мобільний інтернет? Економний тест · 16 МіБ'}</button>):<button className="button" onClick={()=>reveal('settings')}>{tr(planNames[plan])}{plan!=='eco'&&cap<modes[mode].cap?' · '+tr('до')+' '+capText:''}<ChevronDown size={15}/></button>):<>
        <button className="button primary" onClick={start}>{tr('Повторити тест')}</button>
        <button className="button" onClick={()=>reveal('details')}>{tr('Деталі')}</button><button className="button" onClick={report}>{tr('Звіт для підтримки')}</button></>}
        </>}
      </div>
      {finished && (
        <div data-nosnippet="" className="meter-next">
          {unstable ? (
            <a className="inline-button" href={localized('/monitor', en)} onClick={e => follow?.(e, 'monitor')}>
              {en ? 'Latency rose under load. Check connection stability →' : 'Під навантаженням пінг зріс. Перевірити стабільність →'}
            </a>
          ) : finished.external && !finished.interrupted ? (
            <a className="inline-button" href={localized('/stats/compare', en)} onClick={e => follow?.(e, 'analytics/compare')}>
              {en ? 'Compare your result with your city and Ukraine →' : 'Порівняти результат із вашим містом та Україною →'}
            </a>
          ) : null}
        </div>
      )}
      <div data-nosnippet="" className="muted meter-note">
        {busy&&phase>=3&&<div>{progress.download!=null&&<>↓ {number(progress.download,1)} {tr('Мбіт/с')} · </>}{tr('Типовий пінг')} {number(progress.ping,1)} {tr('мс')}</div>}
        {finished?.profileKnown===false&&<div>{en?'Network unknown at test start':'На початку тесту мережа була невідома'}</div>}
        {finished&&<div>{tr('Передано тестових даних')} · {number(finished.bytesTransferred/1048576,1)} {tr('МіБ')}</div>}
        {finished?.stages&&<div>{en?'Download / upload duration':'Час завантаження / віддачі'} · {finished.stages.map(stage=>number(stage.duration/1000,1)).join(' / ')} {tr('с')}</div>}
        {!finished&&!busy&&mode!=='eco'&&<div>{en?'Data volume adapts to your connection speed.':'Обсяг даних підлаштовується під швидкість каналу.'}</div>}
      </div>
      {error&&<div data-nosnippet=""><Notice error>{tr(error)}</Notice></div>}
      <div className="meter-footer">
        <div data-nosnippet=""><Wifi size={20}/><span role="status"><small>{tr('Провайдер')}</small>
          {profileLoading?tr('Визначаємо…'):profileError?<>{en?'Unavailable':'Недоступно'} <button className="inline-button" disabled={busy} onClick={retryProfile}>{tr('Повторити')}</button></>:
          [profile?.isp||profile?.organization,profile?.asn?'AS'+profile.asn:null].filter(Boolean).join(' · ')||tr('Провайдер невідомий')}
          {profile?.privacy.isVpn&&<small>{tr('Можливе використання VPN')}</small>}
        </span></div>
        <button disabled={busy} onClick={()=>reveal('settings')}><Globe size={20}/><span><small>{tr('Сервер')}</small>{tr(automatic&&!finished&&(!running||picking)?'Автоматично':nodes[server])}</span><ChevronDown size={14}/></button>
        <button disabled={busy} onClick={()=>reveal('history')}><History size={20}/>{tr('Історія')}</button>
      </div>
      <dialog className="meter-sheet" ref={dialog} onClose={()=>{if(picking&&!running)activeTest.current?.abort()}} aria-labelledby="meter-heading" onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
       <div data-nosnippet="" className="meter-body">
        <div className="meter-head"><h2 id="meter-heading">{tr(panel==='settings'?'Налаштування':panel==='details'?'Деталі вимірювання':'Історія')}</h2>
        <button aria-label={tr('Закрити')} onClick={()=>dialog.current?.close()}><X/></button></div>
        {panel==='settings'&&<>
<h3>{tr("Сервер")}</h3>
        {v3&&<label className="meter-check"><input type="checkbox" checked={automatic} disabled={running||picking} onChange={e=>{
          setAutomatic(e.target.checked);rank([]);onResult(null);
          if(e.target.checked&&server==='local')setServer('cloud');
        }}/> {en?'Pick the nearest server automatically':'Вибирати найближчий сервер автоматично'}</label>}
      <div className="tele-row"><button className="button" disabled={running} onClick={()=>picking?activeTest.current?.abort():void auto()}>{picking?tr('Скасувати автовибір'):en?'Compare servers · ping and speed':'Порівняти сервери · пінг і швидкість'}</button>
      <small>{tr('Автовибір надсилає запити до всіх зовнішніх вузлів. Вони бачать вашу IP-адресу.')} {tr('Додатково до бюджету тесту до')} {comparisonLimit} {tr('МіБ')} {tr('корисних даних.')}</small></div>
      <div role="status">
        {picking&&<Busy label={tr('Порівнюємо…')}/>}
        {usage>0&&<p>{en?'Selection data counted':'Враховано для вибору вузла'} · {number(usage,1)} {tr('МіБ')}</p>}
        {times.length>0&&<p className="muted"><strong>{tr('Обрано автоматично')} · {tr(nodes[times[0].id])}</strong><br/>
          {tr(mode==='eco'&&v3?'Вибрано найменший пінг.':times[0].mbps===null?'Швидкість не вдалося виміряти. Вибрано найменший пінг.':times.some(t=>t.upMbps!=null)?'Оцінка враховує швидкість в обидва боки (80%) і пінг (20%). Коротка проба дає приблизний результат.':(en?'Two nearest servers by ping, ranked by a short download probe (80%) and ping (20%).':'Два найближчі за пінгом сервери, оцінка за короткою пробою завантаження (80%) і пінгом (20%).'))}</p>}
      </div>
      {times.length>0&&<details style={{marginBottom:16}}>
        <summary>{tr('Порівняння вузлів')}</summary>
        <ol>{times.map(v=><li key={v.id}>{tr(nodes[v.id])} · {number(v.ms,1)} {tr('мс')} · ↓ {number(v.mbps,1)}{v.upMbps!=null?' / ↑ '+number(v.upMbps,1):''} {tr('Мбіт/с')}</li>)}</ol>
      </details>}
      {automatic&&<p className="muted">{tr('Автовибір активний. Натисніть назву вузла для ручного вибору.')}</p>}
      <NodePicker hideLocal={!lab} value={server} disabled={running||picking} change={id => { if (automatic||id !== server) { setAutomatic(false); if(id==='local'&&(streams===6||!streams))selectStreams(3);rank([]);setServer(id); setError(''); onResult(null); } }} />
{error&&<Notice error>{tr(error)}</Notice>}<details className="meter-advanced"><summary>{tr("Розширені налаштування")}</summary>
      <h3>{en?'Test volume':'Обсяг тесту'}</h3>
      <div className="segment speed-mode" aria-label={en?'Test volume':'Обсяг тесту'}>
        {plans.map(key=><button key={key} disabled={busy} aria-pressed={plan===key} onClick={()=>choosePlan(key)}>{tr(planNames[key])}</button>)}
      </div>
      <p className="muted">{en?'Auto runs ≈10 s per direction and sizes the data to your speed. On mobile data or with Data Saver it switches to the 16 MiB test.':'Авто: ≈10 с на кожен напрямок, обсяг даних залежить від швидкості. На мобільному інтернеті або з економією трафіку вмикається тест на 16 МіБ.'}</p>      <div className="tele-row speed-settings">
        <label>Speed Engine <select disabled={running||picking} value={v3?'3':'2'} onChange={e=>{
          const next=e.target.value==='3';
          setV3(next);selectStreams(next&&server!=='local'?0:3);rank([]);onResult(null);
          if(!next)setAutomatic(false);
        }}><option value="3">3.0</option><option value="2">2 / 2.1</option></select></label>
</div>      <div className="tele-row speed-settings"><div className="segment">{(v3&&server!=='local'?[0,1,3,6]:[1,3,6]).filter(n=>server!=='local'||n<=3).map(n=><button key={n} disabled={running} aria-pressed={streams===n} onClick={()=>{selectStreams(n);onResult(null)}}>{n===0?(mode==='eco'?'Auto × 2':'Auto × 2–6'):n===1?'Single':'Multi × '+n}</button>)}</div>
        <label>{tr('Бюджет даних')} <select disabled={running} value={server==='local'?Math.min(32,budget):budget} onChange={e=>{setBudget(+e.target.value);setAutoPlan(false);onResult(null)}}>{[16,32,48,128,256,512,1024,2560].filter(n=>n<=modes[mode].cap&&(server!=='local'||n<=32)).map(n=><option key={n} value={n}>{n===2560?tr('2,5 ГіБ'):n+' '+tr('МіБ')}</option>)}</select></label>
      </div>
      {server==='local'&&<p className="muted">{tr('Місцевий сервер обмежено 32 МіБ.')}</p>}
      {server!=='local'&&mode==='eco'&&<p className="muted">{tr('За стабільної швидкості тест може завершитися раніше.')}</p>}
      {server!=='local'&&mode!=='eco'&&<p className="muted">{en?'The limit is a ceiling: each direction only uses what ≈10–20 s at your measured speed needs.':'Ліміт — це стеля: кожен напрямок бере лише стільки, скільки потрібно на ≈10–20 с за виміряної швидкості.'}</p>}
      <p className="muted">{tr('Multi означає паралельні запити. Ліміт охоплює корисні дані. Службовий трафік і буфери можуть збільшити витрати.')}</p>
      {server==='kyiv'&&<p className="muted">{tr('Для Києва віддача оновлюється після кожного завершеного запиту.')}</p>}
</details><button className="button primary meter-apply" disabled={busy} onClick={()=>dialog.current?.close()}>{tr("Готово")}</button></>}{panel==="details"&&<>    {result?.stages&&<Card className="detail-card">
      <p>{en?'Upload confirmation':'Підтвердження віддачі'} · {result.uploadConfirmation==='body'?'JSON · bytes':result.uploadConfirmation==='header'?'Cloudflare · cf-meta-upload-bytes':result.uploadConfirmation==='status'?(en?'HTTP status only':'Лише статус HTTP'):'—'}</p>
      {result.selection&&<p>{en?'Server selection · counted':'Вибір вузла · враховано'} {number((result.selection.download+result.selection.upload)/1048576,1)} {tr('МіБ')} / {result.selection.budgetMiB} {tr('МіБ')}</p>}
      <h2>Speed Engine {result.version===3?'3.0':result.version} · {tr(result.node)}</h2>
      {result.version===3&&<>
      <p>{tr('Пінг — мінімум, джитер — середня абсолютна різниця сусідніх проб. Для оцінки навантаження використовуємо медіану.')}</p>
      {result.stages.map((s,i)=><p key={i}><strong>{tr(i?'Віддача':'Завантаження')} · ×{s.parallel}</strong> · {s.estimate!=null&&<>{tr('Стабільна швидкість')} {number(s.estimate,1)} · </>}{tr('Середнє')} {number(s.mean,1)} {tr('Мбіт/с')}</p>)}
      <p className="muted">{tr('Для завантаження від 4 с ділимо передачу після прогріву на 20 рівних інтервалів і відкидаємо два найнижчі та два найвищі значення. Для коротких або нерівномірних вимірів та віддачі показуємо середнє за весь час.')}</p></>}
    </Card>}
    {result&&<Quality result={result}/>}
    {result&&<Insights r={result}/>}
    {result?.external && <Card className="detail-card stats-card"><Comparison result={result} profile={result.profileKnown===false?null:profile}/></Card>}
    {result && (
      <Card className="detail-card" style={{ marginBottom: 15 }}>
        <h2>{tr("Деталі вимірювання")}</h2>

        <dl className="facts-list">
          <div><dt>{tr("Початкова HTTP-затримка (медіана)")}</dt><dd>{tr(result.idle == null ? '—' : `${number(result.idle, 1)} мс`)}</dd></div>
          <div><dt>{tr("Варіація затримки (Jitter)")}</dt><dd>{tr(result.jitter == null ? 'Недостатньо вимірів' : `${number(result.jitter, 1)} мс`)}</dd></div>
          <div><dt>{tr("Приріст затримки під завантаженням")}</dt><dd>{tr(delta(result.downloadLatency))}</dd></div>
          <div><dt>{tr("Приріст затримки під віддачею")}</dt><dd>{tr(delta(result.uploadLatency))}</dd></div>
          <div><dt>{tr("Успішних HTTP-запитів у спокої")}</dt><dd>{tr(result.responses)} {tr("із")} {tr(result.attempts)}</dd></div>
          <div><dt>{tr("Передано тестових даних")}</dt><dd>{(result.bytesTransferred / (1024 * 1024)).toFixed(1)} {tr("МіБ")}</dd></div>
        </dl>
      </Card>
    )}

</>}{panel==="history"&&<>{!history.length&&<p>{tr("Історія порожня")}</p>}    {history.length > 0 && (
      <Card className="detail-card">
        <div className="section-head" style={{ marginTop: 0 }}>
          <h2>{tr("Історія вимірювань (локально)")}</h2>
          <button className="button subtle" onClick={()=>{clearHistory();setHistoryLimit(50)}}><Trash2 size={15} /> {tr("Очистити")}</button>
        </div>
        <p className="muted">{tr('Відображено')} {Math.min(historyLimit, history.length)} {tr('із')} {history.length}</p>
        <Trends history={history}/>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={tr("Історія вимірювань (локально)")}>
          <table>
            <thead><tr><th>{tr("Дата")}</th><th>{tr("Вузол")}</th><th>{tr("Завантаження")}</th><th>{tr("Віддача")}</th><th>{en?'Min / median ping':'Пінг мін. / мед.'}</th><th>{tr("Джитер")}</th></tr></thead>
            <tbody>
              {history.slice(0, historyLimit).map((item) => (
                <tr key={item.observedAt}>
                  <td>{displayDate(item.observedAt)}</td><td>{tr(item.node)} · v{item.version??1}</td>
                  <td><strong>{tr(number(item.download, 1))} {tr("Мбіт/с")}</strong></td>
                  <td>{tr(number(item.upload, 1))} {tr("Мбіт/с")}</td>
                  <td>{number(item.minimum,1)} / {number(item.idle,1)} {tr('мс')}</td>
                  <td>{tr(item.jitter != null ? `${number(item.jitter, 1)} мс` : '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {history.length > historyLimit && (
          <div style={{ marginTop: 12, textAlign: 'center' }}>
            <button className="button" onClick={() => setHistoryLimit(n => n + 50)}>{tr('Показати ще')} ({history.length - historyLimit})</button>
          </div>
        )}
      </Card>
    )}
</>}</div></dialog></section>
    {lab&&<div className="tele-row" style={{marginBottom:18}}><a className="button" href="#servers">{tr('Панель серверів')}</a>{admin&&<a className="button" href="#partner">{tr('Стати сервером NetScope')}</a>}</div>}
  </>;
}
