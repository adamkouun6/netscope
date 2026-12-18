import {median,type SpeedMode,type SpeedResult} from './contracts';

export const MiB=1048576;
export const modes={
  quick:{seconds:4,probes:7,cap:48},
  accurate:{seconds:10,probes:15,cap:256},
  pro:{seconds:20,probes:30,cap:2560},
  eco:{seconds:3,probes:5,cap:16},
  auto:{seconds:10,probes:10,cap:256},
  adaptive:{seconds:10,probes:12,cap:2560},
  gigabit:{seconds:10,probes:15,cap:2560}
} satisfies Record<SpeedMode,{seconds:number;probes:number;cap:number}>;

// Time-based by default: the engine forecasts each direction from measured speed, so the cap only guards extremes.
export const initialBudget=(mode:SpeedMode)=>modes[mode].cap;
export const modeNames={adaptive:'Адаптивний',auto:'Автоматичний',eco:'Економний',quick:'Швидкий',accurate:'Точний',pro:'Професійний',gigabit:'Gigabit Pro'};
export function distribution(samples:number[]){
 if(samples.length<8)return;
 const sorted=samples.slice().sort((a,b)=>a-b);
 const percentile=(q:number)=>{
   const x=q*(sorted.length-1),i=Math.floor(x);
   return sorted[i]+(sorted[Math.ceil(x)]-sorted[i])*(x-i);
 };
 const middle=sorted.slice(Math.floor(sorted.length*.1),sorted.length-Math.floor(sorted.length*.1));
 return {p10:percentile(.1),p50:percentile(.5),p90:percentile(.9),trimmed:middle.reduce((a,b)=>a+b,0)/middle.length};
}
export function steady(samples:number[],count=10){
 const window=samples.slice(-count);
 if(window.length<count)return false;
 const mean=window.reduce((a,b)=>a+b,0)/count;
 return mean>0&&Math.sqrt(window.reduce((sum,x)=>sum+(x-mean)**2,0)/count)/mean<.04;
}

export function idleStats(probes:(number|null)[]){
 const valid=probes.filter((x):x is number=>x!==null);
 const differences:number[]=[];
 for(let i=1;i<probes.length;i++){
   const a=probes[i-1],b=probes[i];
   if(a!==null&&b!==null)differences.push(Math.abs(a-b));
 }
 const enough=valid.length>=Math.ceil(probes.length*2/3);
 return {responses:valid.length,attempts:probes.length,idle:enough?median(valid):null,
   jitter:enough&&differences.length>=3?median(differences):null};
}
export function loadedGrade(r:SpeedResult){
 if(!r.external||r.idle===null||r.downloadLatency===null||r.uploadLatency===null||r.interrupted)return null;
 const increase=Math.max(r.downloadLatency,r.uploadLatency)-r.idle;
 return ['A+','A','B','C','D','F'][[5,30,60,200,400].filter(x=>increase>=x).length];
}
export function reliability(r:SpeedResult){
 if(!r.stages||r.interrupted||r.idle===null||r.stages.some(s=>s.duration<1500||s.loadedCount<5))return 'limited';
 if(r.responses<r.attempts||r.stages.some(s=>s.failed>0||s.duration<4000))return 'short';
 return 'sampled';
}
export function score(r:SpeedResult){
 if(!loadedGrade(r)||!r.stages||r.jitter===null||r.stages.some(s=>s.duration<1500||s.loadedCount<5))return null;
 const ratio=(n:number)=>Math.min(1,Math.max(0,n));
 const loaded=Math.max(r.downloadLatency!,r.uploadLatency!);
 const failed=r.attempts-r.responses+r.stages.reduce((v,s)=>v+s.failed,0);
 const total=r.attempts+r.stages.reduce((v,s)=>v+s.attempts,0);
 return Math.round(25*ratio(r.download/100)+15*ratio(r.upload/25)+20*ratio(1-r.idle!/200)+
  15*ratio(1-r.jitter/50)+15*ratio(1-(loaded-r.idle!)/200)+10*ratio(1-failed/total*5));
}
// Per direction. Only measured throughput influences the tier, never the lab target.
export function adaptiveBytes(mbps:number,limit:number){
 const tier=mbps<=50?64:mbps<=100?128:mbps<=300?384:mbps<=500?640:1280;
 return Math.min(limit,tier*MiB);
}
export function chunkSize(bytes:number,ms:number,max:number){
 const target=bytes*750/Math.max(1,ms);
 return Math.min(max,Math.max(65536,Math.round(target/65536)*65536));
}
