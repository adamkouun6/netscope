import {mkdir,readFile,rename,writeFile,stat,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {catalog} from '../service-signals';
import {regions,geoTtl,type GeoSnapshot} from '../geo-availability';
import {ApiFailure,shared} from './base';
import {geoAvailability,remainingTests,retryInstagramUA} from './geo-availability';

const key='netscope:geo:round:v2';
const directory=join(process.cwd(),'data','geo-monitor');
const file=join(directory,'snapshot.json');
const interval=geoTtl*1000;
const names=Object.keys(catalog);
const cost=names.length*regions.length;
const lease=150000;

export function emptySnapshot():GeoSnapshot{
 return {started:0,next:0,phase:'pending',results:{}};
}

export async function snapshot():Promise<GeoSnapshot>{
 const redis=await shared();
 try{
   const raw=redis?await redis.get(key):await readFile(file,'utf8');
   if(raw===null)return emptySnapshot();
   const data=JSON.parse(raw);
   if(!Number.isSafeInteger(data.next)||!Number.isSafeInteger(data.started)||!data.results)throw Error('Invalid monitor state');
   return data;
 }catch(e){
   if(!redis&&(e as NodeJS.ErrnoException).code==='ENOENT')return emptySnapshot();
   throw e;
 }
}

// Reserve the whole round before any external requests, including after a restart.
async function reserve(at:number){
 const redis=await shared();
 const lock=key+':lease';
 if(redis){
   if(!await redis.set(lock,randomUUID(),{NX:true,PX:lease}))return;
 }else{
   await mkdir(directory,{recursive:true});
   const path=join(directory,'lease');
   try{
     if(at-(await stat(path)).mtimeMs<lease)return;
     await unlink(path);
   }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
   try{await writeFile(path,String(at),{flag:'wx'})}
   catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')return;throw e}
 }
 const last=await snapshot();
 if(last.next>at)return;
 const state:GeoSnapshot={started:at,next:at+interval,phase:'checking',results:last.results};
 async function save(){
   const raw=JSON.stringify(state);
   if(redis)await redis.set(key,raw);
   else{
     const temp=file+'.'+randomUUID();
     await writeFile(temp,raw);
     await rename(temp,file);
   }
 }
 await save();
 return {state,save};
}

export async function runRound(state:GeoSnapshot,save:()=>Promise<void>,remaining=remainingTests,
 measure:(name:string)=>ReturnType<typeof geoAvailability>=geoAvailability,now=Date.now,retry=retryInstagramUA){
 const queue=names.slice();
 let stopped=false;
 try{
   if(cost*Math.ceil(3600000/interval)>250||await remaining()<cost){
     state.phase='quota';
     return;
   }
   // Bound concurrency and publish partial results in order for cold starts.
   let writes=Promise.resolve();
   async function worker(){
     while(!stopped&&queue.length&&now()-state.started<110000){
       const name=queue.shift()!;
       try{
         const result=await measure(name);
         state.results[name]=result;
       }catch(error){
         if(error instanceof ApiFailure&&error.status===429)stopped=true;
         continue;
       }
       writes=writes.then(save);
       await writes;
     }
   }
   const tasks=await Promise.allSettled([worker(),worker(),worker(),worker()]);
   // Optional single-country retry only after the full catalog. Reserve the next three rounds.
   const instagram=state.results.Instagram;
   const ua=instagram?.rows.find(r=>r.cc==='UA');
   const cycles=Math.ceil(3600000/interval);
   if(!stopped&&queue.length===0&&instagram?.at>=state.started&&ua&&ua.code===null&&
      (cost+1)*cycles<=250&&now()-state.started<105000){
     try{
       if(await remaining()>cost*(cycles-1)){
         const {at,row}=await retry();
         const first=ua.reason??'unknown';
         delete ua.reason;
         Object.assign(ua,row,{retry:{at,first}});
       }
     }catch{ /* Keep the original evidence if the optional request fails. */ }
   }
   const complete=names.every(n=>state.results[n]?.at>=state.started);
   state.phase=stopped?'quota':complete&&tasks.every(t=>t.status==='fulfilled')?'ready':'failed';
 }catch(error){
   state.phase=error instanceof ApiFailure&&error.status===429?'quota':'failed';
 }finally{await save()}
}

export function startMonitor(){
 async function tick(){
   let delay=15000;
   try{
     const last=await snapshot();
     if(last.next<=Date.now()){
       const round=await reserve(Date.now());
       if(round){
         await runRound(round.state,round.save);
         console.log('Geo monitor',round.state.phase,names.filter(n=>round.state.results[n]?.at>=round.state.started).length,'/',names.length);
         delay=round.state.next-Date.now();
       }
     }else delay=last.next-Date.now();
   }catch(error){console.warn('Geo monitor unavailable',(error as Error).name)}
   setTimeout(tick,Math.max(1000,Math.min(interval,delay))).unref();
 }
 void tick();
}
