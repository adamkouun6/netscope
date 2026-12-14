// Compare download scheduling only. Both versions use the same Kyiv endpoint.
import {runSpeed} from '../src/lib/client.ts';
if(!process.argv.includes('--live'))throw Error('Use --live to transfer ~288 MiB');
console.log('scheduler,streams,bytes,ms,Mbps');
for(const v of [1,2,2,1,1,2]){
  const done=new Error('download complete');
  let start,bytes=0;
  const original=globalThis.fetch;
  globalThis.fetch=async (...args)=>{
    const response=await original(...args);
    if(!String(args[0]).includes('?t=d'))return response;
    const reader=response.body.getReader();
    return {ok:response.ok,headers:response.headers,body:{getReader:()=>({
      cancel:()=>reader.cancel(),
      async read(){
        const part=await reader.read();
        if(!part.done)bytes+=part.value.length;
        return part;
      }
    })}};
  };
  try{
    await runSpeed(p=>{
      if(p.stage===1&&start===undefined)start=performance.now();
      if(p.stage===2){
        const ms=performance.now()-start;
        const counted=Math.min(bytes,48*2**20);
        console.log([v===1?'fixed':'shared',3,counted,ms.toFixed(1),(counted*.008/ms).toFixed(2)].join(','));
        throw done;
      }
    },new AbortController().signal,'accurate','kyiv',3,96,undefined,v);
  }catch(e){if(e!==done)throw e}
  finally{globalThis.fetch=original}
}
