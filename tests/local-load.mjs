// Fixed loopback homepage only. Each batch issues one GET per worker.
import {performance} from 'node:perf_hooks';
import {writeFile,mkdir} from 'node:fs/promises';
const results=[];
for(const workers of [100,500,1000]){
 const times=[];
 const start=performance.now();
 let failed=0;
 await Promise.all(Array.from({length:workers},async()=>{
   const t=performance.now();
   try{
     const r=await fetch('http://127.0.0.1:3009/',{redirect:'error',signal:AbortSignal.timeout(10000)});
     if(!r.ok||!(await r.text()).includes('NetScope'))throw Error();
     times.push(performance.now()-t);
   }catch{failed++}
 }));
 times.sort((a,b)=>a-b);
 const q=p=>times.length?Math.round(times[Math.ceil(times.length*p)-1]):null;
 results.push({workers,ok:times.length,failed,ms:Math.round(performance.now()-start),p50:q(.5),p95:q(.95),p99:q(.99)});
 if(failed){process.exitCode=1;break}
}
console.table(results);
await mkdir('test-results',{recursive:true});
await writeFile('test-results/homepage-load.json',JSON.stringify({at:new Date().toISOString(),results},null,2));
