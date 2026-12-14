'use client';
import {useEffect,useRef,useState} from 'react';
import {runSpeedV2} from '@/lib/speed-v2';
import {median} from '@/lib/contracts';
import {runSpeed} from '@/lib/client';
import {Card,Notice} from './ui';
import {locale,useTranslator} from './language';
import type {Row} from './server-lab';
import {cities} from './server-lab';

const scenarios=[
 ['Ethernet',100,100,5,1,'flat'],['GPON',1000,1000,3,1,'flat'],['Wi-Fi',150,80,25,30,'dip'],['4G',80,20,45,20,'flat'],['5G',500,100,20,8,'flat'],['Satellite',200,25,55,25,'flat'],['DSL',10,5,40,10,'flat'],['Bufferbloat',100,20,150,50,'queue']
] as const;
const rates=[10,50,100,300,500,1000];
const key='netscope:calibration:v2';
type Measurement={mode?:string;measuredJitter?:number|null;loadedDown?:number|null;loadedUp?:number|null;bytes?:number;engine:number;pass:number;upload:number;pattern:string;downP10?:number;downMedian?:number;downP90?:number;downTrimmed?:number;upP10?:number;upMedian?:number;upP90?:number;upTrimmed?:number;downStable:number|null;upStable:number|null;downPeak:number|null;upPeak:number|null;rate:number;delay:number;jitter:number;city:string;down:number;up:number;refDown:number;refUp:number;downMs:number;upMs:number;at:string;idle:number|null;interrupted:boolean};
const fmt=(v:number)=>v.toFixed(2);
const diff=(v:number,target:number)=>((v/target-1)*100).toFixed(2)+'%';
export function Calibration({nodes}:{nodes:Row[]}){
 const tr=useTranslator();
 const t=(ua:string,en:string)=>locale()==='uk-UA'?ua:en;
 const [archive,storeArchive]=useState<Measurement[][]>([]);
 const [index,select]=useState(0);
 const [rows,setRows]=useState<Measurement[]>([]);
 const [rate,choose]=useState(0),[delay,latency]=useState(0),[jitter,vary]=useState(0);
 const [repeat,times]=useState(1),[engine,version]=useState('both'),[pattern,shape]=useState('flat'),[upload,asym]=useState(0);
 const [city,pick]=useState('auto');
 const [status,set]=useState(''),[error,warn]=useState('');
 const active=useRef<AbortController|null>(null);
 const latest=useRef(nodes);latest.current=nodes;
 useEffect(()=>{
   try{const saved=JSON.parse(localStorage.getItem(key)??'[]');if(Array.isArray(saved))setRows(saved);const prev=JSON.parse(localStorage.getItem(key+':archive')??'[]');if(Array.isArray(prev))storeArchive(prev.filter(list=>Array.isArray(list)&&list.length))}catch{}
   return ()=>active.current?.abort();
 },[]);
 function rank(list:Row[]){
   const score=(n:Row)=>(n.ping??1000)+n.stats!.active*15+n.stats!.cpu/5+(n.history.at(-1)??0)/10+n.stats!.labUsed/(n.stats!.labMiB*1048576)*10;
   return list.filter(n=>n.state==='online'&&n.stats&&!n.busy&&(city==='auto'||n.city===city)
    &&n.stats.labMiB-n.stats.labUsed/1048576>=(engine==='ab'?5120:engine==='all'?3072:engine==='both'?512:engine==='giga'||engine==='adaptive'?2560:256)).sort((a,b)=>score(a)-score(b));
 }
 const selected=rank(nodes)[0];
 async function run(){
   if(active.current)return;
   const ctrl=new AbortController();
   active.current=ctrl;warn('');
   const results:Measurement[]=[];
   const queue=rate?[rate]:rates;
   try{
     if(rows.length){
       const prev=[rows,...archive.filter(list=>list[0]?.at!==rows[0].at)].slice(0,6);
       storeArchive(prev);
       try{localStorage.setItem(key+':archive',JSON.stringify(prev))}catch{}
     }
     select(0);setRows([]);
     for(let pass=1;pass<=repeat;pass++)for(const target of queue){
       const n=rank(latest.current)[0];
       if(!n?.stats||document.hidden)throw Error(t('Потрібні активна вкладка і доступний вузол.','Keep this tab active and a node available.'));
       const up=upload||target;
       const rotation=[[1,2,2.1],[2,2.1,1],[2.1,1,2]];
       const versions=engine==='ab'?(pass%2?[2.1,3]:[3,2.1]):engine==='all'?rotation[(pass-1)%3]:engine==='adaptive'?[2.1]:engine==='both'?(pass%2?[1,2]:[2,1]):[engine==='v1'?1:2];
       for(const generation of versions){
       if(document.hidden||ctrl.signal.aborted)throw Error(t('Вкладка неактивна','Tab inactive'));
       const base=location.origin+'/api/local-lab/'+n.city;
       const url=(path:string)=>base+'/'+path+'?run='+cryptoId+'&rate='+target+'&delay='+delay+'&jitter='+jitter+'&up='+up+'&pattern='+pattern;
       const cryptoId=crypto.randomUUID();
       const name=tr(cities[n.city]);
       const server={name,echo:url('ping'),down:url('download')+'&bytes=4194304',up:url('upload')};
       const args=[(p:import('@/lib/client').SpeedProgress)=>set(pass+'/'+repeat+' · v'+generation+' · '+name+' · '+target+' '+tr('Мбіт/с')+' · '+['HTTP','↓','↑'][p.stage]+' '+fmt(p.currentMbps)),ctrl.signal,generation>=2.1?'adaptive':engine==='giga'?'gigabit':'accurate',('ua_'+n.city) as 'ua_kyiv'|'ua_dnipro'|'ua_lviv'|'ua_odesa',generation===3?0:3,generation>=2.1||engine==='giga'?2560:256,server] as const;
       const r=generation===1?await runSpeed(...args):await runSpeedV2(...args,generation===3);
       const metrics=await fetch(url('metrics'),{cache:'no-store',credentials:'omit',signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(3000)])});
       if(!metrics.ok)throw Error('HTTP '+metrics.status);
       const ref=await metrics.json();
       if(!ref.down.mbps||!ref.up.mbps||ref.up.bytes!==r.stages![1].bytes)throw Error(t('Неповна передача','Incomplete transfer'));
       const [d,u]=r.stages!;
       results.push({mode:r.mode,bytes:r.bytesTransferred,measuredJitter:r.jitter,loadedDown:r.downloadLatency,loadedUp:r.uploadLatency,engine:generation,pass,upload:up,pattern,downP10:d.distribution?.p10,downMedian:d.distribution?.p50,downP90:d.distribution?.p90,downTrimmed:d.distribution?.trimmed,upP10:u.distribution?.p10,upMedian:u.distribution?.p50,upP90:u.distribution?.p90,upTrimmed:u.distribution?.trimmed,downStable:d.stable,upStable:u.stable,downPeak:d.peak,upPeak:u.peak,rate:target,delay,jitter,city:n.city,at:r.observedAt,down:r.download,up:r.upload,refDown:ref.down.mbps,refUp:ref.up.mbps,downMs:r.stages![0].duration,upMs:r.stages![1].duration,idle:r.idle,interrupted:!!r.interrupted});
       setRows([...results]);
       try{localStorage.setItem(key,JSON.stringify(results))}catch{}
       }
     }
   }catch(e){if(!ctrl.signal.aborted)warn(String(e))}
   finally{active.current=null;set('')}
 }
 const shown=index?archive[index-1]:rows;
 function csv(){
   if(!shown.length)return;
   const a=document.createElement('a');
   a.download='NetScope-calibration.csv';
   const fields=[...new Set(shown.flatMap(r=>Object.keys(r)))] as (keyof Measurement)[];
   a.href=URL.createObjectURL(new Blob([[fields.join(',')+',downError,upError,downVsNode,upVsNode',...shown.map(r=>fields.map(k=>r[k]??'').join(',')+','+diff(r.down,r.rate)+','+diff(r.up,r.upload)+','+diff(r.down,r.refDown)+','+diff(r.up,r.refUp))].join('\r\n')],{type:'text/csv'}));
   a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }
 return <Card className="detail-card">
  <h2>{t('Симуляція мережі','Network simulation')}</h2>
  <fieldset className="lab-actions" disabled={!!status}>
    <label>{t('Рушій','Engine')} <select value={engine} onChange={e=>version(e.target.value)}><option value="ab">v2.1 ↔ v3.0 · 5120 MiB</option><option value="all">v1 ↔ v2 ↔ v2.1</option><option value="adaptive">v2.1 Adaptive</option><option value="both">v1 ↔ v2</option><option value="v1">v1</option><option value="v2">v2</option><option value="giga">v2 Gigabit Pro</option></select></label>
    <label>{t('Повторів','Runs')} <select value={repeat} onChange={e=>times(+e.target.value)}>{[1,3,5,10].map(v=><option key={v}>{v}</option>)}</select></label>
    <select aria-label={t('Сценарій','Preset')} value="" onChange={e=>{const profile=scenarios.find(s=>s[0]===e.target.value);if(profile){choose(profile[1]);asym(profile[2]);latency(profile[3]);vary(profile[4]);shape(profile[5])}}}><option value="">{t('Застосувати сценарій','Apply preset')}</option>{scenarios.map(s=><option key={s[0]}>{s[0]}</option>)}</select>
    <label>↑ <select value={upload} onChange={e=>asym(+e.target.value)}><option value="0">= ↓</option>{[5,10,20,25,50,80,100,300,500,1000].map(v=><option key={v}>{v}</option>)}</select></label>
    <select aria-label={t('Форма навантаження','Load pattern')} value={pattern} onChange={e=>shape(e.target.value)}>{['flat','dip','pause','busy','queue'].map((v,i)=><option key={v} value={v}>{[t('Рівномірно','Flat'),t('Падіння на 65%','65% dip'),t('Паузи 500 мс','500 ms stalls'),t('Зайнято 50% каналу','50% busy'),t('Черга +100 мс','Queue +100 ms')][i]}</option>)}</select>
  </fieldset>
  {engine==='ab'?<Notice>v2.1 × 3 ↔ v3.0 Auto · 2 × 2560 MiB</Notice>:engine==='adaptive'||engine==='all'?<Notice>{t('Локально · до 2560 МіБ для v2.1, по 256 МіБ для v1 і v2. Тримайте вкладку активною.','Local · up to 2560 MiB for v2.1, 256 MiB each for v1 and v2. Keep the tab active.')}</Notice>:engine==='giga'?<Notice>Gigabit Pro · 2560 MiB</Notice>:<p className="muted">{t('Точний режим · 3 потоки · до 10 с на напрямок і 256 МіБ на профіль. Тримайте вкладку активною. Усі дані передаються в межах ПК.','Accurate · 3 streams · up to 10 s per direction and 256 MiB per profile. Keep this tab active. All traffic stays on this PC.')}</p>}
  <div className="lab-actions">
   <label>{tr('Вузол')} <select disabled={!!status} value={city} onChange={e=>pick(e.target.value)}><option value="auto">{t('Авто','Auto')}</option>{nodes.map(n=><option value={n.city} key={n.city}>{tr(cities[n.city])}</option>)}</select></label>
   <label>↓ {tr('Мбіт/с')} <select disabled={!!status} value={rate} onChange={e=>choose(+e.target.value)}><option value={0}>{t('Усі 6','All 6')}</option>{[10,50,80,100,150,200,300,500,1000].map(v=><option key={v}>{v}</option>)}</select></label>
   <label>{tr('Затримка')} ({tr('мс')}) <select disabled={!!status} value={delay} onChange={e=>latency(+e.target.value)}>{[0,3,5,10,20,25,30,45,55,60,100,150,200].map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Jitter ± ({tr('мс')}) <select disabled={!!status} value={jitter} onChange={e=>vary(+e.target.value)}>{[0,1,5,8,10,15,20,25,30,50].map(v=><option key={v}>{v}</option>)}</select></label>
  </div>
  <small className="muted">{t('Автовибір за HTTP-затримкою, CPU, трафіком і активними запитами','Auto uses HTTP latency, CPU, traffic and active requests')} · {selected?tr(cities[selected.city]):'—'}</small>
  <div className="lab-actions">{status?<><button className="button" onClick={()=>active.current?.abort()}>{t('Зупинити серію','Stop series')}</button><b>{status}</b></>:<button className="button primary" disabled={!selected} onClick={()=>void run()}>{t('Запустити симуляцію','Run simulation')}</button>}{!!shown.length&&<button className="button" onClick={csv}>CSV</button>}</div>
  {!selected&&!status&&<Notice>{t('Немає доступного вузла з достатнім бюджетом для цієї серії.','No available node has sufficient budget for this run.')}</Notice>}
  {error&&<Notice error>{error}</Notice>}
  {archive.length>0&&!status&&<label>{t('Збережені серії','Saved runs')} <select value={index} onChange={e=>select(+e.target.value)}>{[rows,...archive].map((list,i)=><option value={i} key={i}>{i===0?t('Остання','Latest'):new Date(list[0].at).toLocaleString(locale())} · {list.length}</option>)}</select></label>}
  {!!shown.length&&<>
  <div className="tele-row">{[1,2,2.1,3].map(v=>{
    const valid=shown.filter(row=>row.engine===v&&!row.interrupted);
    if(!valid.length)return null;
    const mape=(vsNode:boolean)=>valid.reduce((sum,r)=>sum+Math.abs(r.down/(vsNode?r.refDown:r.rate)-1)+Math.abs(r.up/(vsNode?r.refUp:r.upload)-1),0)*50/valid.length;
    return <p key={v}><strong>v{v} · MAPE {fmt(mape(false))}%</strong><br/><small className="muted">{t('Відносно вузла','Versus node')} · {fmt(mape(true))}% · n = {valid.length}</small></p>
  })}</div>
  {shown.some(r=>!r.interrupted&&Math.min(r.downMs,r.upMs)<1500)&&<Notice>{t('Є фази коротші за 1,5 с. Для швидких каналів повторіть тест у Gigabit Pro. Цю серію можна знайти в архіві.','Some phases lasted less than 1.5 s. For fast connections, repeat in Gigabit Pro. This series will remain in the archive.')}</Notice>}
  <small className="muted">{t('MAPE враховує абсолютні відхилення всіх активних вимірів в обох напрямках. Для змінних профілів орієнтуйтеся на лічильник вузла.','MAPE includes absolute errors from foreground runs in both directions. For varying profiles refer to the node counters.')}</small>
  <div className="table-wrap"><table><thead><tr><th>{t('Медіана','Median')}</th><th>n</th><th>↓</th><th>Δ ↓</th><th>↑</th><th>Δ ↑</th></tr></thead><tbody>
   {[...new Set(shown.map(r=>r.rate))].map(v=>[1,2,2.1,3].map(g=>{
     const group=shown.filter(r=>r.engine===g&&r.rate===v&&!r.interrupted);
     if(!group.length)return null;
     const d=median(group.map(r=>r.down))!,u=median(group.map(r=>r.up))!;
     return <tr key={v+'-'+g}><td>{v}/{group[0].upload} · v{g}</td><td>{group.length}</td><td>{fmt(d)}</td><td>{diff(d,v)}</td><td>{fmt(u)}</td><td>{diff(u,group[0].upload)}</td></tr>
   }))}
  </tbody></table></div>
  <details><summary>{t('Окремі виміри','Individual runs')} · {shown.length}</summary>
  <div className="table-wrap"><table><thead><tr>{[t('Ціль','Target'),t('Вузол ↓/↑','Node ↓/↑'),'NetScope ↓','Δ ↓','NetScope ↑','Δ ↑',t('Час ↓/↑, с','Time ↓/↑, s'),t('Δ до вузла ↓/↑','Δ vs node ↓/↑')].map(k=><th key={k}>{k}</th>)}</tr></thead>
  <tbody>{shown.map(r=><tr key={r.at}><td><strong>{r.rate}/{r.upload} · v{r.engine} #{r.pass}</strong>{r.interrupted?' ⚠':''}<br/><small>{tr(cities[r.city as keyof typeof cities])}</small></td><td>{fmt(r.refDown)} / {fmt(r.refUp)}</td><td>{fmt(r.down)}</td><td>{diff(r.down,r.rate)}</td><td>{fmt(r.up)}</td><td>{diff(r.up,r.upload)}</td><td>{fmt(r.downMs/1000)} / {fmt(r.upMs/1000)}</td><td>{diff(r.down,r.refDown)} / {diff(r.up,r.refUp)}</td></tr>)}</tbody></table></div>
  </details><small className="muted">{new Date(shown[0].at).toLocaleString(locale())} · {[...new Set(shown.map(r=>r.mode??'accurate'))].join(' + ')} · {shown[0].pattern} · {shown[0].delay} ± {shown[0].jitter} {tr('мс')} · {t('Δ відносно цілі. Остання колонка порівнює браузер із лічильником вузла.','Δ versus target. The last column compares the browser with node counters.')}{shown.some(r=>r.interrupted)&&t(' ⚠ Вкладка була у фоні.',' ⚠ Background tab.')}</small></>}
 </Card>
}
