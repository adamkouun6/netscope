import type {SpeedResult} from '@/lib/contracts';
import {reliability} from '@/lib/performance';
import {displayDate} from '@/lib/client';
import {useTranslator,translate} from './language';

export function assess(r:SpeedResult){
 const loaded=Math.max(r.downloadLatency??Infinity,r.uploadLatency??Infinity);
 if(!r.external||reliability(r)==='limited'||!Number.isFinite(loaded)||r.idle===null||!Number.isFinite(r.download)||!Number.isFinite(r.upload))return null;
 const grades=[
   ['Робота / VPN',r.download>=10&&r.upload>=5&&loaded<200],
   ['4K Відео / Стримінг',r.download>=25&&loaded<500],
   ['Відеодзвінки HD',r.download>=5&&r.upload>=3&&loaded<180&&r.idle<120],
   ['Онлайн-ігри',r.jitter===null?null:loaded<100&&r.idle<60&&r.jitter<20],
 ] as const;
 const issue=loaded-r.idle>=100?'load':r.idle>=100?'idle':(r.jitter??0)>=20?'jitter':grades.some(([,ok])=>ok===false)?'limit':null;
 return {grades,issue,loaded} as const;
}

export function Quality({result:r}:{result:SpeedResult}){
 const tr=useTranslator(),en=tr===translate;
 const a=assess(r);
 const advice={
  load:en?'Pause background transfers and repeat the test over Ethernet.':'Призупиніть фонові завантаження й повторіть тест через кабель.',
  idle:en?'High latency. Choose a closer server and compare results.':'Висока затримка. Виберіть ближчий сервер і порівняйте результати.',
  jitter:en?'Latency fluctuates. Move closer to your router and try again over Ethernet.':'Затримка коливається. Підійдіть ближче до роутера й порівняйте з підключенням через кабель.',
  limit:en?'Repeat on another server and compare speeds with your plan.':'Повторіть тест на іншому сервері та порівняйте швидкість зі своїм тарифом.'
 };
 return <section className="card detail-card guide" aria-live="polite">
 <h2>{!a?(en?'Internet quality unavailable':'Якість інтернету не оцінено'):a.issue?(en?'Some activities may be affected':'Для окремих задач можливі затримки'):a.grades.some(([,ok])=>ok===null)?(en?'Partial results':'Часткова оцінка'):(en?'Good for all four activities':'З’єднання підходить для всіх чотирьох задач')}</h2>
 <small>{displayDate(r.observedAt)} · {r.node}</small>
 {!a?<p>{!r.external?(en?'Choose an external server.':'Виберіть зовнішній сервер для перевірки інтернету.'):(en?'Incomplete test. Repeat the measurement.':'Бракує вимірів. Повторіть повний тест.')}</p>:<>
 <div className="badge-row">{a.grades.map(([label,ok])=><span key={label} className={'badge '+(ok===null?'':ok?'badge-ok':'badge-warn')}>{tr(label)} · {tr(ok===null?'Недостатньо вимірів':ok?'Підходить':'Обмежено')}</span>)}</div>
 {a.issue&&<p>{a.issue==='load'&&<>{en?'Latency under load':'Затримка під навантаженням'} {Math.round(r.idle!)} → {Math.round(a.loaded)} {tr('мс')}. </>}{advice[a.issue]}</p>}
 </>}
 </section>
}
