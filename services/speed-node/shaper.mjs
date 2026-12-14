import {setTimeout as sleep} from 'node:timers/promises';
import {once} from 'node:events';

// One clock per direction. Allow up to 40 ms to recover from scheduler delays.
function lane(rate,pattern){
  let due=0,first=null,last=0,count=0;
  return {
    async pace(bytes,arrival){
      if(first===null)first=arrival;
      const now=performance.now();
      const elapsed=now-first;
      const dip=pattern==='dip'&&elapsed%3000>=1800;
      const pause=pattern==='pause'&&elapsed%4000>=1700&&elapsed%4000<2200;
      const effective=rate*(dip ? .35 : pattern==='busy' ? .5 : 1);
      due=Math.max(due||first,now-40,pause?now+2200-elapsed%4000:0)+bytes*8/(effective*1000);
      const wait=due-now;
      if(wait>=1)await sleep(wait);
    },
    record(n){count+=n;last=performance.now()},
    stats(){return {bytes:count,ms:first===null?0:last-first,mbps:count&&last>first?count*8/(last-first)/1000:0}}
  };
}
export function shaper(){
  let current;
  return function profile(request,res){
    const url=new URL(request.url,'http://localhost');
    const [id,bandwidth,latency,variation]=['run','rate','delay','jitter'].map(k=>url.searchParams.get(k));
    const rate=Number(bandwidth),delay=Number(latency),jitter=Number(variation);
    const upRate=Number(url.searchParams.get('up')??rate),pattern=url.searchParams.get('pattern')??'flat';
    if(!Number.isInteger(upRate)||upRate<1||upRate>1000||rate<1||rate>1000||!Number.isInteger(rate))return null;
    if(!/^[a-f0-9-]{36}$/.test(id??'')||
      !Number.isInteger(delay)||delay<0||delay>200||!Number.isInteger(jitter)||jitter<0||jitter>50)return null;
    if(current?.id!==id){
      if(url.pathname!=='/ping'||current?.active)return null;
      current={id,rate,upRate,pattern,delay,jitter,active:0,down:lane(rate,pattern),up:lane(upRate,pattern)};
    }
    const c=current;
    if(upRate!==c.upRate||pattern!==c.pattern||rate!==c.rate||delay!==c.delay||jitter!==c.jitter)return null;
    c.active++;
    res.once('close',()=>{c.active--});
    const arrival=performance.now();
    return {
      path:url.pathname==='/download'?'/download?bytes='+url.searchParams.get('bytes'):url.pathname,
      async delay(){
        const ms=(pattern==='queue'&&c.active>1?100:0)+delay+(Math.random()*2-1)*jitter;
        if(ms>0)await sleep(ms);
      },
      async send(payload){
        const block=Math.max(8192,Math.min(1048576,Math.floor(rate*1250)));
        for(let i=0;i<payload.length;i+=block){
          const chunk=payload.subarray(i,i+block);
          if(res.destroyed)return;
          await c.down.pace(chunk.length,arrival);
          if(res.destroyed)return;
          const ok=res.write(chunk);
          c.down.record(chunk.length);
          if(!ok)await once(res,'drain',{signal:AbortSignal.timeout(5000)});
        }
        res.end();
      },
      async receive(req){
        // HTTP frames are often smaller than the system timer quantum at high speeds.
        // Coalesce accounting (without storing the data) and pace the final partial block.
        const block=Math.max(8192,Math.min(1048576,Math.floor(upRate*1250)));
        let bytes=0,queued=0;
        for await(const part of req){
          bytes+=part.length;
          queued+=part.length;
          if(queued>=block){
            await c.up.pace(queued,arrival);
            c.up.record(queued);
            queued=0;
          }
        }
        if(queued){
          await c.up.pace(queued,arrival);
          c.up.record(queued);
        }
        return bytes;
      },
      stats:()=>({down:c.down.stats(),up:c.up.stats()})
    };
  }
}
