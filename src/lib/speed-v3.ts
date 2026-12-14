import {idleStats,MiB} from './performance';

export function latencyV3(values:(number|null)[]){
 const stats=idleStats(values);
 const valid=values.filter((v):v is number=>v!==null);
 const deltas=values.slice(1).flatMap((v,i)=>v===null||values[i]===null?[]:[Math.abs(v-values[i])]);
 return {...stats,minimum:stats.idle===null?null:Math.min(...valid),
   jitter:stats.jitter===null?null:deltas.reduce((a,b)=>a+b,0)/deltas.length};
}

// Only scale during the first half. Stop after a step without a measurable gain.
export function ramp(seconds:number,limit:number){
 let count=Math.min(2,limit),last=0,priorBytes=0,previous=0,finished=false;
 return {
   get count(){return count},
   update(ms:number,bytes:number){
     if(finished||ms>=seconds*500||count>=limit||ms-last<900)return count;
     const rate=(bytes-priorBytes)*.008/(ms-last);
     if(!rate)return count;
     const target=rate<25?2:rate<100?3:rate<300?4:6;
     if(previous&&rate<previous*1.06)finished=true;
     else if(count<target){
       count=Math.min(limit,target,count+2);
       previous=rate;
     }
     last=ms;priorBytes=bytes;
     return count;
   }
 };
}

// Forecast a full phase with headroom. Never shrink an existing reservation.
export function phaseBudget(bytes:number,ms:number,seconds:number,limit:number){
 return Math.min(limit,Math.max(8*MiB,Math.ceil(bytes*seconds*1500/ms/MiB)*MiB));
}

export type Point={ms:number;bytes:number};
export function estimate(points:Point[]){
 const last=points.at(-1);
 if(!last||last.ms<4000||points.length<22||points[0].ms!==0)return;
 for(let i=1;i<points.length;i++){
   const dt=points[i].ms-points[i-1].ms;
   if(dt<=0||dt>400||points[i].bytes<points[i-1].bytes)return;
 }
 let i=1;
 function at(ms:number){
   while(i<points.length-1&&points[i].ms<ms)i++;
   const a=points[i-1],b=points[i];
   return a.bytes+(b.bytes-a.bytes)*(ms-a.ms)/(b.ms-a.ms);
 }
 const width=(last.ms-750)/20;
 let prev=at(750);
 const slices=Array.from({length:20},(_,j)=>{
   const end=at(750+(j+1)*width);
   const rate=(end-prev)*.008/width;
   prev=end;
   return rate;
 });
 const sorted=slices.slice().sort((a,b)=>a-b);
 // Keep stalls visible. Sparse progress events or very uneven links need the whole-phase mean.
 if(sorted[1]<=0||sorted[17]>sorted[2]*3)return;
 const trimmed=sorted.slice(2,18).reduce((s,x)=>s+x,0)/16;
 return {trimmed,slices};
}

// Join every request including those added after the initial launch.
export type Grow=(target:number)=>void;
export function runPool(initial:number,work:()=>Promise<void>,attach?:(grow:Grow)=>void){
 return new Promise<void>((resolve,reject)=>{
   let total=0,active=0,closed=false;
   const grow:Grow=target=>{
     while(!closed&&total<target){
       total++;active++;
       work().then(()=>{if(!--active){closed=true;resolve()}},error=>{closed=true;reject(error)});
     }
   };
   grow(initial);
   attach?.(grow);
 });
}
