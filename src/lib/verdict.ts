// Speed test verdict: pure thresholds per activity, no UI and no gating.
// Units: download/upload in Mbit/s, idle/jitter/bloat in ms, failRate as a fraction (0.01 = 1%).
import type {SpeedResult} from './contracts';

export type Level='good'|'borderline'|'poor'|'unknown';
export type Metric='download'|'upload'|'idle'|'jitter'|'bloat'|'failRate';
export type Activity='gaming'|'cloudGaming'|'calls'|'video4k'|'streaming';
export type VerdictInput=Record<Metric,number|null>;
export type ActivityVerdict={level:Level;reasons:Metric[]};

type Check={metric:Metric;good:(v:number)=>boolean;fair:(v:number)=>boolean};
const atLeast=(metric:Metric,good:number,fair=good):Check=>({metric,good:v=>v>=good,fair:v=>v>=fair});
const atMost=(metric:Metric,good:number,fair=good):Check=>({metric,good:v=>v<=good,fair:v=>v<=fair});

export const activities:Activity[]=['gaming','cloudGaming','calls','video4k','streaming'];

// One number means the same limit for good and borderline: below it the activity is poor.
export const rules:Record<Activity,Check[]>={
  gaming:[atLeast('download',3),atLeast('upload',1),atMost('idle',50,100),atMost('jitter',15,30),atMost('bloat',30,60),atMost('failRate',0,0.01)],
  // Cloud gaming: borderline idle is strictly below 80 ms.
  cloudGaming:[atLeast('download',25),{metric:'idle',good:v=>v<=40,fair:v=>v<80},atMost('jitter',15,30),atMost('bloat',30,60)],
  calls:[atLeast('download',3.8,1.5),atLeast('upload',3.8,1.5),atMost('idle',60,100),atMost('jitter',15,30),atMost('failRate',0.001,0.01),atMost('bloat',30,60)],
  video4k:[atLeast('download',25,15)],
  streaming:[atLeast('upload',8,6)],
};

/** Rate one activity: the worst metric wins; a missing metric it needs makes it unknown. */
export function rate(activity:Activity,input:VerdictInput):ActivityVerdict{
  const reasons:Metric[]=[];
  let level:Level='good';
  for(const check of rules[activity]){
    const value=input[check.metric];
    if(value===null||!Number.isFinite(value))return {level:'unknown',reasons:[check.metric]};
    if(check.good(value))continue;
    reasons.push(check.metric);
    if(!check.fair(value))level='poor';
    else if(level==='good')level='borderline';
  }
  return {level,reasons};
}

export function verdict(input:VerdictInput):Record<Activity,ActivityVerdict>{
  return Object.fromEntries(activities.map(a=>[a,rate(a,input)])) as Record<Activity,ActivityVerdict>;
}

/**
 * Share of idle latency probes that got no response. Not IP packet loss.
 * Probes sent while the line is saturated are left out: they can hit the 1.8 s
 * timeout behind the test's own transfers, so on fast lines they measure the
 * test, not the connection. Latency under load is judged by bloat instead.
 */
export function failRate(r:Pick<SpeedResult,'attempts'|'responses'>):number|null{
  const failed=r.attempts-r.responses;
  return Number.isFinite(failed)&&Number.isFinite(r.attempts)&&r.attempts>0?Math.max(0,failed)/r.attempts:null;
}

export function verdictInput(r:SpeedResult):VerdictInput{
  const finite=(v:number|null|undefined)=>v!=null&&Number.isFinite(v)?v:null;
  const idle=finite(r.idle),down=finite(r.downloadLatency),up=finite(r.uploadLatency);
  return {
    download:finite(r.download),
    upload:finite(r.upload),
    idle,
    jitter:finite(r.jitter),
    bloat:idle===null||down===null||up===null?null:Math.max(down,up)-idle,
    failRate:failRate(r),
  };
}
