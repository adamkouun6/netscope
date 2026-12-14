import {runPool,type Grow} from './speed-v3';
// For fixed-file servers only. The caller accounts for the final partial chunk.
export async function downloadShared(
  streams:number, signal:AbortSignal, deadline:()=>number,
  request:(signal:AbortSignal)=>Promise<Response>, consume:(bytes:number)=>boolean, attach?:(grow:Grow)=>void
){
  const end=new AbortController();
  const stop=AbortSignal.any([signal,end.signal]);
  let capped=false;
  const timer=setTimeout(()=>end.abort(),Math.max(0,deadline()-performance.now()));
  async function read(){
    try{
      // A gigabit test can outlast the server's 500 MB response.
      for(let attempt=0;attempt<4&&!stop.aborted&&performance.now()<deadline();attempt++){
        const response=await request(stop);
        if(!response.ok||!response.body||response.headers.get('content-type')?.includes('text/html'))
          throw Error('Завантаження тестових даних не вдалося.');
        const reader=response.body.getReader();
        let total=0;
        while(!stop.aborted){
          const part=await reader.read();
          if(stop.aborted)return;
          if(performance.now()>=deadline()){end.abort();return}
          if(part.done)break;
          total+=part.value.length;
          if(consume(part.value.length)){
            capped=true;
            end.abort();
            return;
          }
        }
        if(!total||total<Number(response.headers.get('content-length')))
          throw Error('Отримано неповні тестові дані.');
      }
      if(!stop.aborted&&performance.now()<deadline())throw Error('Отримано неповні тестові дані.');
    }catch(error){
      if(!end.signal.aborted)throw error;
    }
  }
  try{
    await runPool(streams,read,attach);
    signal.throwIfAborted();
    return capped;
  }finally{
    clearTimeout(timer);
    end.abort();
  }
}
