'use client';

import {useTranslator,locale} from './language';
import { useEffect, useRef, useState } from 'react';
import { Play,SlidersHorizontal,Globe,Wifi,History,Square,ChevronDown,X,Trash2 } from 'lucide-react';
import {Insights,Trends} from './speed-insights';
import {runSpeedV2} from '@/lib/speed-v2';
import {initialBudget,modes,modeNames} from '@/lib/performance';
import {ids,nodes} from '@/lib/nodes';
import type {SpeedMode} from '@/lib/contracts';
import {compareNodes} from '@/lib/client';
import {candidates,probeMiB} from '@/lib/node-selection';
import {Comparison} from './comparison';
import type { Identity,SpeedResult } from '@/lib/contracts';
import { displayDate, userMessage, type SpeedProgress } from '@/lib/client';
import { NodePicker } from './node-picker';
import type { NodeId } from '@/lib/nodes';
import { Busy, Card, Notice } from './ui';

const HISTORY_KEY = 'netscope:speed-history';

import {SpeedDial} from './speed-dial';
import {Quality,assess} from './quality';

export default function SpeedPanel({ launch=false,lab,admin,profile,result, onResult }: { launch?:boolean;lab:boolean;admin:boolean;profile:Identity|null;result: SpeedResult | null; onResult: (result: SpeedResult | null) => void }) {
  const tr=useTranslator();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SpeedProgress>({ stage: 0, currentMbps: 0, samples: [] });
  const [error, setError] = useState('');
  const [history, setHistory] = useState<SpeedResult[]>([]);
  const [v3,setV3]=useState(!result||result.version===3);
  const [automatic,setAutomatic]=useState(!result&&ids.some(id=>id.startsWith('ua_')));
  const [mode,setMode]=useState<SpeedMode>(result?.mode??'adaptive');
  const [streams,selectStreams]=useState(result?.dynamic?0:result?.streams??0);
  const [budget,setBudget]=useState<number>(initialBudget(mode));
  const [picking,pick]=useState(false);
  const [times,rank]=useState<Awaited<ReturnType<typeof compareNodes>>>([]);
  async function choose(signal:AbortSignal){
    rank([]);
    const results=await compareNodes(signal,v3?{location:profile,eco:mode==='eco'}:undefined);
    if(results[0]?.ms==null)throw Error('Вузол не відповідає. Виберіть інший сервер.');
    rank(results);
    setServer(results[0].id);
    return results[0].id;
  }
  async function auto(){
    if(activeTest.current)return;
    const controller=new AbortController();
    activeTest.current=controller;
    pick(true);setError('');rank([]);
    try{
      await choose(controller.signal);
      setAutomatic(false);onResult(null);
    }catch(e){if(!controller.signal.aborted)setError(userMessage(e))}
    finally{pick(false);activeTest.current=null}
  }
  const [server, setServer] = useState<NodeId>(result&&ids.includes(result.serverId)&&(result.serverId!=='local'||lab)?result.serverId:ids.find(id=>id.startsWith('ua_'))??'cloud');
  const activeTest = useRef<AbortController | null>(null);

  useEffect(() => {
    const connection=(navigator as Navigator & {connection?:{saveData?:boolean;type?:string}}).connection;
    if(!result&&(connection?.saveData||connection?.type==='cellular')){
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
    if (server!=='local' && budget>512 && !window.confirm(tr('Тест може використати до')+' '+budget+' '+tr('МіБ')+(extra?' + '+extra+' '+tr('МіБ')+' '+tr('на вибір сервера'):'')+'. '+tr('Продовжити?'))) return;
    const controller = new AbortController();
    activeTest.current = controller;
    setRunning(true);
    setError('');
    setProgress({ stage: 0, currentMbps: 0, samples: [] });
    onResult(null);
    try {
      let target=server;
      if(automatic){
        pick(true);
        target=await choose(controller.signal);
        pick(false);
      }
      const measured = await runSpeedV2(setProgress, controller.signal, mode,target,streams,budget,undefined,v3);
      if (controller.signal.aborted) return;
      onResult(measured);
      const next = [measured, ...history].map((r,i)=>i<4?r:{...r,stages:undefined}).slice(0, 500);
      setHistory(next);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    } catch (failure) {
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
  const finished=result&&!busy?result:null;
  const quality=finished?assess(finished):null;
  const cap=server==='local'?Math.min(32,budget):budget;
  const extra=automatic?(v3?mode==='eco'?0:Math.min(3,candidates.length):candidates.length)*probeMiB:0;
  const title=finished?'Тест завершено':['Тест швидкості','Вибираємо сервер','Перевіряємо затримку','Завантаження','Віддача'][phase];
  return <>
    <section className="speed-hero meter" data-phase={phase}>
      <button className="meter-gear" aria-label={tr('Налаштування')} disabled={busy} onClick={()=>reveal('settings')}><SlidersHorizontal size={19}/></button>
      <h1 aria-live="polite">{tr(title)}</h1>
      <div className="muted">{finished?tr(finished.node):phase===1?tr('Порівнюємо…'):busy?tr(nodes[server]):tr('Ціль на напрямок')+' · '+modes[mode].seconds+' '+tr('с')}</div>
      <div className="meter-face">
        {!finished&&<SpeedDial progress={progress} phase={phase}/>}
        {!busy&&!finished&&<button className="meter-start" aria-label={tr('Запустити тест')} onClick={start}>
          <Play size={26}/><b>{tr('Почати')}</b><span>{tr('тест швидкості')}</span>
        </button>}
        {busy&&<div className="meter-live">
          <b>{tr(['','З’єднання','Пінг','↓ Завантаження','↑ Віддача'][phase])}</b>
          {phase<3&&<strong>{phase===2&&progress.ping!=null?number(progress.ping,1):'···'}</strong>}
          <span>{phase===2?tr('мс'):phase>=3?tr('Мбіт/с'):' '}</span>
        </div>}
        {finished&&<div className="meter-end" role="status">
          <div className="meter-pair">
            {[finished.download,finished.upload].map((v,i)=><div key={i}><span>{i?'↑ ':'↓ '}{tr(i?'Віддача':'Завантаження')}</span><b>{number(v,1)}</b><small>{tr('Мбіт/с')}</small></div>)}
          </div>
          <div className="meter-lat"><span>{tr('Пінг')} <b>{number(finished.minimum??finished.idle,1)} {tr('мс')}</b></span><span>{tr('Джитер')} <b>{number(finished.jitter,1)} {tr('мс')}</b></span></div>
          <p className={(quality&&!quality.issue)||(!quality&&finished.external&&!finished.interrupted&&finished.download>=25&&finished.upload>=5&&(finished.idle??999)<100)?'good':'muted'}>
            {quality
              ? tr(quality.issue?'Для окремих задач можливі затримки':quality.grades.every(([,ok])=>ok)?'✓ Підходить для ігор, 4K і відеодзвінків':'Часткова оцінка')
              : finished.external&&!finished.interrupted&&finished.download>0
                ? tr(finished.download>=25&&finished.upload>=5&&(finished.idle??999)<100
                    ? '✓ Експрес-оцінка (4 с): вистачить для 4K, відеодзвінків і роботи'
                    : 'Експрес-оцінка (4 с). Для точної оцінки під навантаженням запустіть «Звичайний» тест.')
                : tr('Бракує вимірів. Повторіть повний тест.')}
          </p>
        </div>}
      </div>
      <div className="meter-actions">
        {busy?<button className="button" onClick={()=>activeTest.current?.abort()}><Square size={13}/>{tr('Зупинити тест')}</button>:<>
        {!finished?<button className="button" onClick={()=>reveal('settings')}>{tr(mode==='adaptive'?'Звичайний':modeNames[mode])}<ChevronDown size={15}/></button>:<>
        <button className="button primary" onClick={start}>{tr('Повторити тест')}</button>
        <button className="button" onClick={()=>reveal('details')}>{tr('Деталі')}</button></>}
        </>}
      </div>
      <div className="muted meter-note">
        {busy&&phase>=3&&<div>{progress.download!=null&&<>↓ {number(progress.download,1)} {tr('Мбіт/с')} · </>}{tr('Типовий пінг')} {number(progress.ping,1)} {tr('мс')}</div>}
        {finished&&<div>{tr('Передано тестових даних')} · {number(finished.bytesTransferred/1048576,1)} {tr('МіБ')}</div>}
        {tr('Ліміт тесту')} {cap===2560?tr('2,5 ГіБ'):cap+' '+tr('МіБ')}{extra>0?' + '+extra+' '+tr('МіБ')+' '+tr('на вибір сервера'):''}
        {!busy&&server!=='local'&&<><br/>{tr(automatic?'Автовибір надсилає запити до всіх зовнішніх вузлів. Вони бачать вашу IP-адресу.':'Вузол бачить вашу IP-адресу.')}</>}
      </div>
      {error&&<Notice error>{tr(error)}</Notice>}
      <div className="meter-footer">
        <div><Wifi size={20}/><span><small>{tr('Провайдер')}</small>{profile?.isp||profile?.organization||'—'}</span></div>
        <button disabled={busy} onClick={()=>reveal('settings')}><Globe size={20}/><span><small>{tr('Сервер')}</small>{tr(automatic&&!finished&&(!running||picking)?'Автоматично':nodes[server])}</span><ChevronDown size={14}/></button>
        <button disabled={busy} onClick={()=>reveal('history')}><History size={20}/>{tr('Історія')}</button>
      </div>
      <dialog className="meter-sheet" ref={dialog} onClose={()=>{if(picking&&!running)activeTest.current?.abort()}} aria-labelledby="meter-heading" onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
       <div className="meter-body">
        <div className="meter-head"><h2 id="meter-heading">{tr(panel==='settings'?'Налаштування':panel==='details'?'Деталі вимірювання':'Історія')}</h2>
        <button aria-label={tr('Закрити')} onClick={()=>dialog.current?.close()}><X/></button></div>
        {panel==='settings'&&<>
<h3>{tr("Режим спідтесту")}</h3>      <div className="segment speed-mode" aria-label={tr("Режим спідтесту")}>
        {(Object.keys(modeNames) as SpeedMode[]).map((key)=><button key={key} disabled={busy} aria-pressed={mode===key} onClick={()=>{rank([]);setMode(key);setBudget(initialBudget(key));onResult(null)}}>{tr(key==='adaptive'?'Звичайний':modeNames[key])} · {modes[key].seconds} {tr('с')}</button>)}
      </div>
<h3>{tr("Сервер")}</h3>
        {v3&&<label className="meter-check"><input type="checkbox" checked={automatic} disabled={running||picking} onChange={e=>{
          setAutomatic(e.target.checked);rank([]);onResult(null);
          if(e.target.checked&&server==='local')setServer('cloud');
        }}/> {tr('Вибирати вузол перед кожним тестом')}</label>}
      <div className="tele-row"><button className="button" disabled={running} onClick={()=>picking?activeTest.current?.abort():void auto()}>{tr(picking?'Скасувати автовибір':'Авто · пінг і швидкість')}</button>
      <small>{tr('Автовибір надсилає запити до всіх зовнішніх вузлів. Вони бачать вашу IP-адресу.')} {tr('Додатково до бюджету тесту до')} {(v3?mode==='eco'?0:Math.min(3,candidates.length):candidates.length)*probeMiB} {tr('МіБ')} {tr('корисних даних.')}</small></div>
      <div role="status">
        {picking&&<Busy label={tr('Порівнюємо…')}/>}
        {times.length>0&&<p className="muted"><strong>{tr('Обрано автоматично')} · {tr(nodes[times[0].id])}</strong><br/>
          {tr(mode==='eco'&&v3?'Вибрано найменший пінг.':times[0].mbps===null?'Швидкість не вдалося виміряти. Вибрано найменший пінг.':'Оцінка враховує швидкість в обидва боки (80%) і пінг (20%). Коротка проба дає приблизний результат.')}</p>}
      </div>
      {times.length>0&&<details style={{marginBottom:16}}>
        <summary>{tr('Порівняння вузлів')}</summary>
        <ol>{times.map(v=><li key={v.id}>{tr(nodes[v.id])} · {number(v.ms,1)} {tr('мс')} · ↓ {number(v.mbps,1)}{v.upMbps!=null?' / ↑ '+number(v.upMbps,1):''} {tr('Мбіт/с')}</li>)}</ol>
      </details>}
      {automatic&&<p className="muted">{tr('Автовибір активний. Натисніть назву вузла для ручного вибору.')}</p>}
      {budget>512&&server!=='local'&&<Notice>{tr('Для мобільного інтернету виберіть «Економний».')}</Notice>}
      <NodePicker hideLocal={!lab} value={server} disabled={running||picking} change={id => { if (automatic||id !== server) { setAutomatic(false); if(id==='local'&&(streams===6||!streams))selectStreams(3);rank([]);setServer(id); setError(''); onResult(null); } }} />
{error&&<Notice error>{tr(error)}</Notice>}<details className="meter-advanced"><summary>{tr("Розширені налаштування")}</summary>      <div className="tele-row speed-settings">
        <label>Speed Engine <select disabled={running||picking} value={v3?'3':'2'} onChange={e=>{
          const next=e.target.value==='3';
          setV3(next);selectStreams(next&&server!=='local'?0:3);rank([]);onResult(null);
          if(!next)setAutomatic(false);
        }}><option value="3">3.0</option><option value="2">2 / 2.1</option></select></label>
</div>      <div className="tele-row speed-settings"><div className="segment">{(v3&&server!=='local'?[0,1,3,6]:[1,3,6]).filter(n=>server!=='local'||n<=3).map(n=><button key={n} disabled={running} aria-pressed={streams===n} onClick={()=>{selectStreams(n);onResult(null)}}>{n===0?(mode==='eco'?'Auto × 2':'Auto × 2–6'):n===1?'Single':'Multi × '+n}</button>)}</div>
        <label>{tr('Бюджет даних')} <select disabled={running} value={server==='local'?Math.min(32,budget):budget} onChange={e=>{setBudget(+e.target.value);onResult(null)}}>{[16,32,48,128,256,512,1024,2560].filter(n=>n<=modes[mode].cap&&(server!=='local'||n<=32)).map(n=><option key={n} value={n}>{n} {tr('МіБ')}</option>)}</select></label>
      </div>
      {server==='local'&&<p className="muted">{tr('Місцевий сервер обмежено 32 МіБ.')}</p>}
      {server!=='local'&&['auto','quick','eco'].includes(mode)&&<p className="muted">{tr('За стабільної швидкості тест може завершитися раніше.')}</p>}
      {server!=='local'&&(mode==='gigabit'||mode==='adaptive')&&<Notice>{mode==='adaptive'?tr('Ліміт обирається за виміряною швидкістю окремо для кожного напрямку. Задайте максимальний бюджет перед запуском.'):tr('Gigabit Pro може використати до 2,5 ГіБ корисних даних. Перевірте бюджет перед запуском.')}</Notice>}
      <p className="muted">{tr('Multi означає паралельні запити. Ліміт охоплює корисні дані. Службовий трафік і буфери можуть збільшити витрати.')}</p>
      {server==='kyiv'&&<p className="muted">{tr('Для Києва віддача оновлюється після кожного завершеного запиту.')}</p>}
</details><button className="button primary meter-apply" disabled={busy} onClick={()=>dialog.current?.close()}>{tr("Готово")}</button></>}{panel==="details"&&<>    {result?.version===3&&result.stages&&<Card className="detail-card">
      <h2>Speed Engine 3.0 · {tr(result.node)}</h2>
      <p>{tr('Пінг — мінімум, джитер — середня абсолютна різниця сусідніх проб. Для оцінки навантаження використовуємо медіану.')}</p>
      {result.stages.map((s,i)=><p key={i}><strong>{tr(i?'Віддача':'Завантаження')} · ×{s.parallel}</strong> · {s.estimate!=null&&<>{tr('Стабільна швидкість')} {number(s.estimate,1)} · </>}{tr('Середнє')} {number(s.mean,1)} {tr('Мбіт/с')}</p>)}
      <p className="muted">{tr('Для завантаження від 4 с ділимо передачу після прогріву на 20 рівних інтервалів і відкидаємо два найнижчі та два найвищі значення. Для коротких або нерівномірних вимірів та віддачі показуємо середнє за весь час.')}</p>
    </Card>}
    {result&&<Quality result={result}/>}
    {result&&<Insights r={result}/>}
    {result?.external && <Card className="detail-card stats-card"><Comparison result={result} profile={profile}/></Card>}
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
          <button className="button subtle" onClick={clearHistory}><Trash2 size={15} /> {tr("Очистити")}</button>
        </div>
        <Trends history={history}/>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr("Дата")}</th><th>{tr("Вузол")}</th><th>{tr("Завантаження")}</th><th>{tr("Віддача")}</th><th>{tr("Пінг")}</th><th>{tr("Джитер")}</th></tr></thead>
            <tbody>
              {history.slice(0,50).map((item) => (
                <tr key={item.observedAt}>
                  <td>{displayDate(item.observedAt)}</td><td>{tr(item.node)} · v{item.version??1}</td>
                  <td><strong>{tr(number(item.download, 1))} {tr("Мбіт/с")}</strong></td>
                  <td>{tr(number(item.upload, 1))} {tr("Мбіт/с")}</td>
                  <td>{tr(item.idle != null ? `${number(item.minimum??item.idle)} мс` : '—')}</td>
                  <td>{tr(item.jitter != null ? `${number(item.jitter, 1)} мс` : '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    )}
</>}</div></dialog></section>
    {lab&&<div className="tele-row" style={{marginBottom:18}}><a className="button" href="#servers">{tr('Панель серверів')}</a>{admin&&<a className="button" href="#partner">{tr('Стати сервером NetScope')}</a>}</div>}
  </>;
}
