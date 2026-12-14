'use client';
import {modeNames,reliability} from '@/lib/performance';
import {useState} from 'react';
import {locale,useTranslator} from './language';
import {median,type SpeedResult} from '@/lib/contracts';
import {api,post,userMessage} from '@/lib/client';
import {Card} from './ui';

const fmt=(n:number)=>n.toLocaleString(locale(),{maximumFractionDigits:1});
export function Trace({samples,latency,label,summary,failedAt=[]}:{summary?:number;failedAt?:number[];samples:number[];latency:(number|null)[];label:string}){
 const tr=useTranslator();
 if(samples.length<2)return null;
 const max=Math.max(1,...samples),ms=Math.max(1,...latency.map(x=>x??0));
 function line(series:(number|null)[],peak:number){
   return series.map((n,i)=>n===null?'':(series[i-1]==null?'M':'L')+(i*580/(samples.length-1))+' '+(124-116*n/peak)).join(' ');
 }
 return <div className="test-trace">
  <div className="tele-row"><b>{label} · {fmt(summary??samples.at(-1)!)} {tr('Мбіт/с')}</b><span>{tr('Затримка')} · {latency.some(x=>x!=null)?fmt(ms):'—'} {tr('мс')}</span></div>
  <svg viewBox="0 0 580 132" role="img" aria-label={label}>
    {[8,37,66,95,124].map(y=><path key={y} d={'M0 '+y+'H580'} stroke="var(--border)"/>)}
    <path d={line(samples,max)} stroke="var(--action)" strokeWidth="2.5" fill="none"/>
    <path d={line(latency,ms)} stroke="#eb8a30" strokeWidth="2" fill="none"/>
    {latency.map((v,i)=>v===null?null:<circle key={i} cx={i*580/(samples.length-1)} cy={124-116*v/ms} r="2.2" fill="#eb8a30"/>)}
    {failedAt.map((idx,i)=><path key={'fail'+i} transform={'translate('+Math.min(575,Math.max(5,idx*580/(samples.length-1)))+' 124)'} d="M-4 -4L4 4M-4 4L4 -4" stroke="#dc4242" strokeWidth="2"/>)}
  </svg>
 </div>;
}

function ReferenceTable({r}:{r:SpeedResult}){
 const tr=useTranslator();
 const [values,set]=useState<Record<string,string>>({});
 return <details>
   <summary>{tr('Порівняти з Ookla, Cloudflare та Fast.com')}</summary>
   <p>{tr('Введіть результати з цього підключення в Мбіт/с. Відсоток показує різницю NetScope відносно введеного значення. Дані залишаються у вкладці.')}</p>
   <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:10,fontSize:13,alignItems:'center'}}>
    <b>NetScope</b><span>↓ {fmt(r.download)}</span><span>↑ {fmt(r.upload)}</span>
    {['Ookla','Cloudflare','Fast.com'].map(name=><div key={name} style={{display:'contents'}}>
      <b>{name}</b>{[r.download,r.upload].map((speed,i)=>{
       const key=name+i,ref=Number(values[key]?.replace(',','.'));
       return <label key={key} style={{minWidth:0}}><input aria-label={name+' '+tr(i?'Віддача':'Завантаження')} inputMode="decimal" placeholder={i?'↑':'↓'} style={{width:'100%',minWidth:0}} value={values[key]??''} onChange={e=>set({...values,[key]:e.target.value})}/>
       {Number.isFinite(ref)&&ref>0?<output>{speed>ref?'+':''}{fmt((speed/ref-1)*100)}%</output>:null}</label>
      })}
    </div>)}
   </div>
 </details>
}

function saveFile(data:Blob,name:string){
 const link=document.createElement('a');link.download='NetScope-'+name;
 link.href=URL.createObjectURL(data);link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}
function png(r:SpeedResult){
 const canvas=document.createElement('canvas');canvas.width=1120;canvas.height=540;
 const ctx=canvas.getContext('2d')!;
 ctx.fillStyle='#101b33';ctx.fillRect(0,0,1120,540);
 function text(value:string,x:number,y:number,size:number,color='#e7eefc'){
   ctx.fillStyle=color;ctx.font='bold '+size+'px Segoe UI, sans-serif';ctx.fillText(value,x,y);
 }
 text('NetScope',60,86,48,'#75dcca');text(r.node,60,158,32);
 text('DOWNLOAD',60,255,22,'#8dbaff');text('UPLOAD',570,255,22,'#8dbaff');
 text(fmt(r.download)+' Mbps',60,335,57);text(fmt(r.upload)+' Mbps',570,335,57);
 text('HTTP RTT  '+(r.idle==null?'—':fmt(r.minimum??r.idle))+' ms      Jitter  '+(r.jitter==null?'—':fmt(r.jitter))+' ms      Bufferbloat  '+(r.grade??'—'),60,420,26);
 text(new Date(r.observedAt).toLocaleString(locale()),60,490,22,'#aabbdc');
 canvas.toBlob(blob=>{if(blob)saveFile(blob,'speed.png')});
}

export function Insights({r}:{r:SpeedResult}){
 const tr=useTranslator();
 const [message,set]=useState('');
 const [sent,mark]=useState(false);
 const [mobile,choose]=useState(false);
 if(!r.stages)return null;
 async function submit(){
   mark(true);
   try{
    await api('speed-community',post({consent:true,download:r.download,upload:r.upload,serverId:r.serverId,mobile}));
    set(tr('Вимір додано'));
   }catch(e){set(userMessage(e));mark(false)}
 }
 return <Card className="detail-card speed-insights">
 <div className="tele-row"><h2>{tr('Якість з’єднання')}</h2><div className="badge-row">
 <span className="badge">{r.score==null?tr('Недостатньо вимірів'):r.score+' / 100'}</span>
 <span className="badge">v{r.version===3?'3.0':r.version??1} · {r.interrupted||r.stages.some(s=>s.duration<1500||s.loadedCount<5)?tr('Мало даних'):r.stages.some(s=>s.duration<4000)?tr('Короткий тест'):tr('Тривалий тест')}</span>
 <span className="badge">Bufferbloat · {r.grade??'—'}</span></div></div>
 {reliability(r)==='limited'?<p className="muted">{tr('Орієнтовний результат. Для повторного тесту залиште вкладку відкритою та перевірте бюджет даних.')}</p>:
  reliability(r)==='short'?<p className="muted">{tr('Коротка передача або пропуски проб. Повторіть тест на тому самому вузлі.')}</p>:
  <p className="muted">{tr('Достатньо проб для цього маршруту. Для порівняння перевірте інший вузол.')}</p>}
 {r.interrupted&&<p>{tr('Вкладка була у фоні. Повторіть тест.')}</p>}
 {r.stages.some(s=>s.capped)&&<p className="muted">{tr('Досягнуто ліміту даних або запитів. Короткі виміри можуть бути нестабільні.')}</p>}
 <div className="table-wrap"><table><thead><tr>{['Мбіт/с','Середнє','Після прогріву','Пік за 1 с','Час','Невдалі HTTP'].map(x=><th key={x}>{tr(x)}</th>)}</tr></thead>
 <tbody>{r.stages.map((s,i)=><tr key={i}><td>{tr(i?'Віддача':'Завантаження')}</td>
 {[s.mean,s.stable,s.peak].map((v,j)=><td key={j}>{v==null?'—':fmt(v)}</td>)}<td>{s.duration<1000?fmt(s.duration)+' '+tr('мс'):fmt(s.duration/1000)+' '+tr('с')}</td><td>{s.failed} / {s.attempts}</td></tr>)}</tbody></table></div>
 {(r.version??1)>=2&&<details><summary>{tr('Розподіл швидкості')}</summary>
 <p>{tr('Після прогріву, від 8 інтервалів. Усічене середнє відкидає по 10% з обох країв.')}</p>
 {r.stages.map((s,i)=><p key={i}>{i?'↑':'↓'} {s.distribution?Object.entries(s.distribution).map(([k,v])=>k+' '+fmt(v)).join(' · '):'—'} {s.early&&tr('Стабільна швидкість, тест завершено раніше')}</p>)}</details>}
 <div className="trace-pair">{r.stages.map((s,i)=><Trace summary={s.mean} failedAt={s.failedAt} key={i} samples={s.samples} latency={s.latency} label={tr(i?(r.serverId==='kyiv'?'Віддача · накопичене середнє':'Віддача'):'Завантаження')}/>)}</div>
 <details><summary>{tr('Методика NetScope')}</summary><p>{tr('Синя лінія — швидкість, помаранчева — HTTP-затримка. Шкали окремі. Середнє враховує весь час передачі. Після прогріву відкидаємо перші 0,75 с. Пік — чотири послідовні інтервали приблизно по 250 мс. Невдалі HTTP-запити не вимірюють втрату пакетів.')}</p>
 <p>{tr('Оцінка NetScope враховує завантаження (25), віддачу (15), затримку (20), джитер (15), приріст затримки (15) і успішність запитів (10). Bufferbloat за гіршим приростом медіани. Межі A+, A, B, C, D, F — 5, 30, 60, 200, 400 мс.')}</p></details>
 {r.external&&<ReferenceTable key={r.observedAt} r={r}/>}
 <div className="tele-row"><button className="button" onClick={()=>png(r)}>PNG</button><button className="button" onClick={()=>window.print()}>{tr('Друк / PDF')}</button></div>
 {r.external&&!r.interrupted&&r.stages.every(s=>s.duration>=1500)&&<details><summary>{tr('Добровільний внесок у рейтинг')}</summary>
 <p>{tr('Натиснувши кнопку, ви погоджуєтеся передати швидкості й тип підключення. Сервер визначить ASN і місто за IP. У статистиці немає IP. Зберігаємо до 30 днів, публікуємо від 10 вимірів.')}</p>
 <label><input type="checkbox" checked={mobile} disabled={sent} onChange={e=>choose(e.target.checked)}/> {tr('Мобільний')}</label>
 <button className="button" disabled={sent} onClick={submit}>{tr('Надіслати цей вимір')}</button><p role="status">{message}</p></details>}
 </Card>;
}

export function Trends({history}:{history:SpeedResult[]}){
 const tr=useTranslator();
 const [days,choose]=useState(30);
 const [rate,update]=useState('');
 const list=history.filter(r=>r.external&&Date.parse(r.observedAt)>=Date.now()-days*86400000).reverse();
 const groups=new Map<string,SpeedResult[]>();
 for(const r of list){
   const id=[r.version??1,r.serverId,r.mode,r.dynamic?'auto':r.streams].join('/');
   if(!groups.has(id))groups.set(id,[]);
   groups.get(id)!.push(r);
 }
 const average=(rows:SpeedResult[])=>rows.length?fmt(rows.reduce((n,r)=>n+r.download,0)/rows.length):'—';
 const times=(a:number,b:number)=>list.filter(r=>{const h=new Date(r.observedAt).getHours();return h>=a&&h<b});
 const typical=median(list.map(r=>r.download));
 const dips=typical===null?[]:list.filter(r=>r.download<typical*.7);
 function exportData(csv:boolean){
   const keys=['observedAt','serverId','version','mode','streams','dynamic','download','upload','meanDownload','meanUpload','minimum','idle','jitter','downloadLatency','uploadLatency','bytesTransferred','score','grade'] as const;
   const data=csv?[keys.join(','),...history.map(r=>keys.map(k=>'"'+String(r[k]??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(','))].join('\r\n'):JSON.stringify(history,null,2);
   saveFile(new Blob([data],{type:csv?'text/csv':'application/json'}),csv?'history.csv':'history.json');
 }
 return <div className="speed-insights">
 <div className="tele-row"><div className="segment">{[1,7,30,365].map((d,i)=><button key={d} aria-pressed={d===days} onClick={()=>choose(d)}>{tr(['Доба','Тиждень','Місяць','Рік'][i])}</button>)}</div>
 <div className="segment"><button onClick={()=>exportData(true)}>CSV</button><button onClick={()=>exportData(false)}>JSON</button></div></div>
 {list.length>0&&<>
 <p>{tr('Зовнішні тести')} · {list.length} · {tr('Мін / Медіана / Макс')} · {[Math.min(...list.map(r=>r.download)),typical!,Math.max(...list.map(r=>r.download))].map(fmt).join(' / ')} {tr('Мбіт/с')}</p>
 <details><summary>{tr('Медіани за серверами та режимами')}</summary>
 {Array.from(groups,([key,rows])=>{
   const r=rows[0];
   const mode=r.mode?tr(modeNames[r.mode]??''):'';
   return <p key={key}><b>{tr(r.node)} · v{r.version??1}</b>{mode&&<span> · {mode} × {r.streams??'—'}</span>} · n = {rows.length}<br/>
    ↓ {fmt(median(rows.map(v=>v.download))!)} ↑ {fmt(median(rows.map(v=>v.upload))!)} {tr('Мбіт/с')}</p>;
 })}
 </details>
 <Trace samples={list.map(r=>r.download)} latency={list.map(r=>r.idle)} label={tr('Завантаження')}/>
 <p className="muted">06–12 · {average(times(6,12))} / 18–24 · {average(times(18,24))} {tr('Мбіт/с')} · {tr('Падіння понад 30% від медіани')} · {dips.length}</p>
 <label>{tr('Тариф, Мбіт/с')} <input type="number" min="1" style={{maxWidth:120}} value={rate} onChange={e=>update(e.target.value)}/></label>
 {+rate>0&&<b> {fmt(list.at(-1)!.download*100/+rate)}% · {tr('Останній зовнішній тест')}</b>}
 </>}
 </div>;
}
