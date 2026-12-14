import {median} from './contracts';
import {ids,nodeCity,endpoints,type NodeId} from './nodes';
import {MiB} from './performance';

export const candidates=ids.filter(id=>id!=='local');
export const probeMiB=4;
export const uploadProbeMiB=2;
export type Candidate={id:NodeId;ms:number|null;mbps:number|null;upMbps?:number|null};

export function rankNodes(rows:Candidate[]){
  const best=Math.max(0,...rows.map(r=>r.ms===null?0:r.mbps??0));
  const bestUp=Math.max(0,...rows.map(r=>r.ms===null?0:r.upMbps??0));
  const hasUpload=bestUp>0&&rows.some(r=>r.upMbps!==undefined);
  const score=(r:Candidate)=>{
    if(r.ms===null)return -2;
    if(!best||!r.mbps)return -1;
    const lat=.2*40/(40+r.ms);
    if(hasUpload){
      const downPart=r.mbps/best;
      const upPart=r.upMbps?r.upMbps/bestUp:0;
      // Balanced bidirectional score: penalize nodes heavily throttled in either direction.
      const balance=Math.min(downPart,upPart)<.45?.65:1;
      return (.52*downPart+.28*upPart)*balance+lat;
    }
    // Relative throughput carries 80%. Latency credit halves at 40 ms.
    return .8*r.mbps/best+lat;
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
  let start=performance.now(),warmAt=0,warmBytes=0;
  let bytes=0;
  try{
    const url=new URL(server.down);
    url.searchParams.set('n',String(Math.random()));
    const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,timeout,end.signal])});
    if(!response.ok||!response.body||response.headers.get('content-type')?.includes('text/html')||
       (nodeCity(id)&&response.headers.get('x-netscope-city')!==nodeCity(id)))return null;
    start=performance.now();
    const reader=response.body.getReader();
    while(bytes<limit){
      const part=await reader.read();
      if(part.done)return null;
      bytes+=Math.min(part.value.length,limit-bytes);
      if(!warmAt&&bytes>=524288&&bytes<limit){warmAt=performance.now();warmBytes=bytes;}
    }
  }catch{
    signal.throwIfAborted();
    // Slow links may not complete 4 MiB in two seconds.
    if(!timeout.aborted||bytes<65536)return null;
  }finally{
    end.abort();
  }
  const now=performance.now();
  if(warmAt&&bytes-warmBytes>=MiB&&now-warmAt>=25)return (bytes-warmBytes)*.008/(now-warmAt);
  return bytes*.008/Math.max(1,now-start);
}

export async function probeUpload(id:NodeId,signal:AbortSignal){
  signal.throwIfAborted();
  const server=endpoints(id);
  if(!server)return null;
  const limit=uploadProbeMiB*MiB;
  const seed=crypto.getRandomValues(new Uint8Array(65536));
  const body=new Blob(Array(Math.ceil(limit/65536)).fill(seed)).slice(0,limit);
  const timeout=AbortSignal.timeout(2200);
  const combined=AbortSignal.any([signal,timeout]);
  const start=performance.now();
  try{
    const res=await fetch(server.up,{method:'POST',body,credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:combined});
    if(!res.ok)return null;
    if(id==='cloud'&&Number(res.headers.get('cf-meta-upload-bytes'))!==limit)return null;
    if(nodeCity(id)&&res.headers.get('x-netscope-city')!==nodeCity(id))return null;
    await res.body?.cancel().catch(()=>{});
    return limit*.008/Math.max(1,performance.now()-start);
  }catch{
    signal.throwIfAborted();
    return null;
  }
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
 const top=rows.filter(r=>r.ms!==null).sort((a,b)=>cost(a)-cost(b)).slice(0,3);
 const cloud=rows.find(r=>r.id==='cloud'&&r.ms!==null);
 if(cloud&&top.length===3&&!top.some(r=>r.id==='cloud'))top[2]=cloud;
 return top;
}
export async function selectNode(signal:AbortSignal,ping:Probe,download:Probe=probeDownload,options?:{location?:Location|null;eco?:boolean;upload?:Probe}){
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
  // Concurrent transfers would compete for the same connection.
  for(const row of options?.eco?[]:options?shortlist(rows,options.location):rows){
    signal.throwIfAborted();
    if(row.ms!==null){
      row.mbps=await download(row.id,signal);
      if(options?.upload&&row.mbps!==null){
        signal.throwIfAborted();
        row.upMbps=await options.upload(row.id,signal);
      }
    }
  }
  signal.throwIfAborted();
  return rankNodes(rows);
}
