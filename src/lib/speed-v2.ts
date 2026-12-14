import type {SpeedMode, SpeedResult} from './contracts';
import type {SpeedProgress} from './client';
import type {NodeId,endpoints} from './nodes';

export function runSpeedV2(onProgress:(progress:SpeedProgress)=>void,signal:AbortSignal,
 mode:SpeedMode,id:NodeId,streams:number,budget:number,override?:NonNullable<ReturnType<typeof endpoints>>,v3=false){
 return new Promise<SpeedResult>((resolve,reject)=>{
   signal.throwIfAborted();
   const worker=new Worker(new URL('./speed-worker.ts',import.meta.url),{type:'module'});
   let hidden=document.hidden;
   const track=()=>{hidden ||= document.hidden};
   function stop(){
     worker.terminate();
     document.removeEventListener('visibilitychange',track);
     signal.removeEventListener('abort',cancel);
   }
   function cancel(){stop();reject(signal.reason)}
   document.addEventListener('visibilitychange',track);
   signal.addEventListener('abort',cancel,{once:true});
   worker.onerror=e=>{stop();reject(Error(e.message||'Speedtest worker unavailable'))};
   worker.onmessage=({data})=>{
     if(data.progress){onProgress(data.progress);return}
     stop();
     if(data.error){reject(Error(data.error));return}
     const r:SpeedResult=data.result;
     if(hidden){r.interrupted=true;r.score=null;r.grade=null}
     resolve(r);
   };
   worker.postMessage({mode,id,streams,budget,override,v3});
 });
}
