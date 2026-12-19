import type {SpeedResult} from '@/lib/contracts';
import {reliability} from '@/lib/performance';
import {displayDate} from '@/lib/client';
import {activities,verdict,verdictInput,type Activity,type Level,type Metric} from '@/lib/verdict';
import {useTranslator,translate} from './language';

export const activityLabels:Record<Activity,string>={
  gaming:'Онлайн-ігри',
  cloudGaming:'Хмарні ігри',
  calls:'Відеодзвінки 1080p',
  video4k:'4K відео',
  streaming:'Трансляція',
};
const levelLabels:Record<Level,string>={good:'Підходить',borderline:'На межі',poor:'Обмежено',unknown:'Недостатньо вимірів'};
const levelClass:Record<Level,string>={good:'badge-ok',borderline:'badge-warn',poor:'badge-danger',unknown:''};
// Which advice to show when a metric keeps an activity below "good"; earlier wins.
const issues:[Metric,'load'|'idle'|'jitter'|'failures'|'limit'][]=[['bloat','load'],['idle','idle'],['jitter','jitter'],['failRate','failures'],['download','limit'],['upload','limit']];

export function assess(r:SpeedResult){
 const loaded=Math.max(r.downloadLatency??Infinity,r.uploadLatency??Infinity);
 if(!r.external||reliability(r)==='limited'||!Number.isFinite(loaded)||r.idle===null||!Number.isFinite(r.download)||!Number.isFinite(r.upload))return null;
 const input=verdictInput(r);
 const verdicts=verdict(input);
 const levels=activities.map(a=>verdicts[a].level);
 const summary=levels.includes('poor')?'poor':levels.includes('unknown')?'partial':levels.includes('borderline')?'borderline':'good';
 const worst=levels.includes('poor')?'poor':'borderline';
 const reasons=new Set(activities.filter(a=>verdicts[a].level===worst).flatMap(a=>verdicts[a].reasons));
 const issue=summary==='good'||summary==='partial'&&!levels.includes('borderline')?null:issues.find(([m])=>reasons.has(m))?.[1]??null;
 return {verdicts,input,summary,issue,loaded} as const;
}

/** Short headline under the speed dial. Same thresholds as the detailed card. */
export function headline(a:NonNullable<ReturnType<typeof assess>>){
 return a.summary==='good'?'✓ Підходить для ігор, 4K і відеодзвінків':a.summary==='poor'?'Для окремих задач можливі затримки':a.summary==='borderline'?'Частина задач на межі':'Часткова оцінка';
}

/** Express runs are not rated in full: only 4K and calls, from whatever was measured. */
export function roughlyEnough(r:SpeedResult){
 const v=verdict(verdictInput(r));
 return v.video4k.level==='good'&&v.calls.level==='good';
}

export function Quality({result:r}:{result:SpeedResult}){
 const tr=useTranslator(),en=tr===translate;
 const a=assess(r);
 const advice={
  load:en?'Pause background transfers and repeat the test over Ethernet.':'Призупиніть фонові завантаження й повторіть тест через кабель.',
  idle:en?'High latency. Choose a closer server and compare results.':'Висока затримка. Виберіть ближчий сервер і порівняйте результати.',
  jitter:en?'Latency fluctuates. Move closer to your router and try again over Ethernet.':'Затримка коливається. Підійдіть ближче до роутера й порівняйте з підключенням через кабель.',
  failures:en?'Some requests got no response. Repeat the test on another server.':'Частина запитів залишилася без відповіді. Повторіть тест на іншому сервері.',
  limit:en?'Repeat on another server and compare speeds with your plan.':'Повторіть тест на іншому сервері та порівняйте швидкість зі своїм тарифом.'
 };
 const percent=(v:number)=>(v*100).toLocaleString(en?'en-US':'uk-UA',{maximumFractionDigits:1});
 return <section className="card detail-card guide" aria-live="polite">
 <h2>{!a?(en?'Internet quality unavailable':'Якість інтернету не оцінено'):a.summary==='poor'?(en?'Some activities may be affected':'Для окремих задач можливі затримки'):a.summary==='partial'?(en?'Partial results':'Часткова оцінка'):a.summary==='borderline'?(en?'Some activities are borderline':'Частина задач на межі'):(en?'Good for all five activities':'З’єднання підходить для всіх п’яти задач')}</h2>
 <small>{displayDate(r.observedAt)} · {r.node}</small>
 {!a?<p>{!r.external?(en?'Choose an external server.':'Виберіть зовнішній сервер для перевірки інтернету.'):(en?'Incomplete test. Repeat the measurement.':'Бракує вимірів. Повторіть повний тест.')}</p>:<>
 <div className="badge-row">{activities.map(id=>{const level=a.verdicts[id].level;return <span key={id} className={('badge '+levelClass[level]).trim()}>{tr(activityLabels[id])} · {tr(levelLabels[level])}</span>})}</div>
 {a.input.failRate!==null&&<p className="muted">{tr('Невдалі запити')} · {percent(a.input.failRate)}% · {en?'Idle HTTP probes without a response, not IP packet loss.':'HTTP-проби в простої без відповіді, не втрата IP-пакетів.'}</p>}
 {a.issue&&<p>{a.issue==='load'&&<>{en?'Latency under load':'Затримка під навантаженням'} {Math.round(r.idle!)} → {Math.round(a.loaded)} {tr('мс')}. </>}{advice[a.issue]}</p>}
 </>}
 </section>
}
