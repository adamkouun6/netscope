import {probeUpload} from './node-selection';
import {endpoints,nodeCity,type NodeId} from './nodes';
import {MiB} from './performance';
import {interval} from './stability';

const downloadBytes=MiB,uploadBytes=MiB/2;
export const trafficMiB=(minutes:number)=>Math.ceil(minutes*60000/interval)*(downloadBytes+uploadBytes)/MiB;

// Include request latency in both short transfers. A timeout is not a zero speed.
export async function monitorDownload(id:NodeId,signal:AbortSignal){
  const server=endpoints(id);
  if(!server)return null;
  const url=new URL(server.down);
  if(url.searchParams.has('bytes'))url.searchParams.set('bytes',String(downloadBytes));
  if(url.searchParams.has('ckSize'))url.searchParams.set('ckSize',String(downloadBytes/MiB));
  url.searchParams.set('n',String(Math.random()));
  const end=new AbortController();
  const start=performance.now();
  try{
    const res=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(1950),end.signal]),
      cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    if(!res.ok||!res.body||res.headers.get('content-type')?.includes('text/html')||
       (nodeCity(id)&&res.headers.get('x-netscope-city')!==nodeCity(id)))return null;
    const reader=res.body.getReader();
    let bytes=0;
    while(bytes<downloadBytes){
      const part=await reader.read();
      if(part.done)return null;
      bytes+=part.value.byteLength;
    }
    return downloadBytes*.008/Math.max(1,performance.now()-start);
  }catch{
    signal.throwIfAborted();
    return null;
  }finally{end.abort()}
}

export const monitorUpload=(id:NodeId,signal:AbortSignal)=>probeUpload(id,signal,uploadBytes);
