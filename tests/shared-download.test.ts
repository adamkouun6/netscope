import {test} from 'node:test';
import assert from 'node:assert/strict';
import {downloadShared} from '../src/lib/shared-download';

function stalled(signal:AbortSignal):Promise<Response>{
  return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
}

test('a fast reader can finish the shared budget and cancel a stalled request',async()=>{
  let requests=0,bytes=0;
  const until=performance.now()+1000;
  const capped=await downloadShared(2,new AbortController().signal,()=>until,async signal=>{
    if(++requests===1)return stalled(signal);
    return new Response(new Uint8Array(8));
  },n=>(bytes+=Math.min(12-bytes,n))>=12);
  assert.equal(capped,true);
  assert.equal(bytes,12);
  assert.equal(requests,3);
});

test('deadline cancels blocked downloads, user cancellation rejects',async()=>{
  const controller=new AbortController();
  const until=performance.now()+30;
  assert.equal(await downloadShared(1,controller.signal,()=>until,stalled,()=>false),false);
  const result=downloadShared(2,controller.signal,()=>performance.now()+1000,stalled,()=>false);
  controller.abort();
  await assert.rejects(result,{name:'AbortError'});
});

test('empty, truncated and HTML responses fail',async()=>{
  for(const response of [new Response(''),new Response('x',{headers:{'content-length':'5'}}),
    new Response('error',{headers:{'content-type':'text/html'}})]){
    await assert.rejects(downloadShared(1,new AbortController().signal,()=>performance.now()+500,
      async()=>response,()=>false));
  }
});
