import {endpoints} from '../src/lib/nodes.ts';
if(!process.argv.includes('--live'))throw Error('Use --live for two simultaneous download checks');
console.log('run,seconds,kyivMbps,cloudMbps,totalMbps');
for(let run=1;run<=2;run++){
  const stop=new AbortController();
  const ids=['kyiv','cloud'];
  await Promise.all(ids.map(id=>fetch(endpoints(id).echo,{method:id==='kyiv'?'HEAD':'GET',signal:AbortSignal.timeout(4000)})));
  const counts=[0,0];
  const start=performance.now();
  const timer=setTimeout(()=>stop.abort(),4000);
  async function read(i){
    try{
      while(!stop.signal.aborted){
        const r=await fetch(endpoints(ids[i]).down+'&n='+Math.random(),{signal:stop.signal});
        if(!r.ok||!r.headers.get('content-type')?.includes('octet-stream'))throw Error('Unexpected response');
        for await(const chunk of r.body){
          if(stop.signal.aborted)return;
          counts[i]+=chunk.length;
          if(counts[i]>=96*2**20){stop.abort();return}
        }
      }
    }catch(error){if(!stop.signal.aborted)throw error}
  }
  try{
    await Promise.all([0,1,0,1,0,1].map(read));
    const ms=performance.now()-start;
    console.log([run,ms/1000,...[...counts,counts[0]+counts[1]].map(n=>(n*.008/ms).toFixed(2))].join(','));
  }finally{stop.abort();clearTimeout(timer)}
}
