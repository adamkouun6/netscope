import {median} from './contracts';
import {ids,nodeCity,endpoints,type NodeId} from './nodes';
import {MiB} from './performance';

export const candidates=ids.filter(id=>id!=='local');
export const probeMiB=4;
export type Candidate={id:NodeId;ms:number|null;mbps:number|null};

export function rankNodes(rows:Candidate[]){
  const best=Math.max(0,...rows.map(r=>r.ms===null?0:r.mbps??0));
  const score=(r:Candidate)=>{
    if(r.ms===null)return -2;
    if(!best||!r.mbps)return -1;
    // Relative throughput carries 80%. Latency credit halves at 40 ms.
    return .8*r.mbps/best+.2*40/(40+r.ms);
  };
  return [...rows].sort((a,b)=>score(b)-score(a)||(a.ms??Infinity)-(b.ms??Infinity));
}

export async function probeDownload(id:NodeId,signal:AbortSignal){
  signal.throwIfAborted();
  const server=endpoints(id);
  if(!server)return null;
  const limit=probeMiB*MiB;
  const timeout=AbortSignal.timeout(2000);
  const end=new AbortController();
  const start=performance.now();
  let bytes=0;
  try{
    const url=new URL(server.down);
    url.searchParams.set('n',String(Math.random()));
    const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,timeout,end.signal])});
    if(!response.ok||!response.body||response.headers.get('content-type')?.includes('text/html')||
       (nodeCity(id)&&response.headers.get('x-netscope-city')!==nodeCity(id)))return null;
    const reader=response.body.getReader();
    while(bytes<limit){
      const part=await reader.read();
      if(part.done)return null;
      bytes+=Math.min(part.value.length,limit-bytes);
    }
  }catch{
    signal.throwIfAborted();
    // Slow links may not complete 4 MiB in two seconds.
    if(!timeout.aborted||bytes<65536)return null;
  }finally{
    end.abort();
  }
  return bytes*.008/Math.max(1,performance.now()-start);
}

type Probe=(id:NodeId,signal:AbortSignal)=>Promise<number|null>;
type Location={lat:number|null;lon:number|null};
const cities:Partial<Record<NodeId,[number,number]>>={
 kyiv:[50.45,30.52],fra:[50.11,8.68],ams:[52.37,4.9],lon:[51.51,-.13],
 ua_kyiv:[50.45,30.52],ua_lviv:[49.84,24.03],ua_dnipro:[48.46,35.05],ua_odesa:[46.48,30.73]
};
export function shortlist(rows:Candidate[],location?:Location|null){
 // Use geography only as a tie-breaker within 5 ms. Anycast has no fixed location.
 function cost(row:Candidate){
   const city=cities[row.id];
   if(!city||location?.lat==null||location.lon==null)return row.ms!+2.5;
   const distance=Math.hypot(city[0]-location.lat,(city[1]-location.lon)*Math.cos(location.lat*Math.PI/180));
   return row.ms!+Math.min(5,distance/4);
 }
 return rows.filter(r=>r.ms!==null).sort((a,b)=>cost(a)-cost(b)).slice(0,3);
}
export async function selectNode(signal:AbortSignal,ping:Probe,download:Probe=probeDownload,options?:{location?:Location|null;eco?:boolean}){
  const rows=await Promise.all(candidates.map(async(id):Promise<Candidate>=>{
    const samples:number[]=[];
    for(let i=0;i<4;i++){
      signal.throwIfAborted();
      const ms=await ping(id,signal);
      if(ms===null&&i===0)break;
      if(i>0&&ms!==null)samples.push(ms);
    }
    return {id,ms:samples.length>=2?median(samples):null,mbps:null};
  }));
  // Concurrent downloads would compete for the same connection.
  for(const row of options?.eco?[]:options?shortlist(rows,options.location):rows){
    signal.throwIfAborted();
    if(row.ms!==null)row.mbps=await download(row.id,signal);
  }
  signal.throwIfAborted();
  return rankNodes(rows);
}
