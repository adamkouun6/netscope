import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankNodes,probeDownload,selectNode} from '../src/lib/node-selection';

test('speed can outweigh latency, but ping breaks close races',()=>{
  const kyiv={id:'kyiv',ms:14,mbps:89} as const;
  const cloud={id:'cloud',ms:55,mbps:313} as const;
  assert.equal(rankNodes([kyiv,cloud])[0].id,'cloud');
  assert.equal(rankNodes([cloud,{...kyiv,mbps:310}])[0].id,'kyiv');
  assert.equal(rankNodes([cloud,{...kyiv,mbps:null}])[0].id,'cloud');
  const throttledUp={id:'fra',ms:30,mbps:280,upMbps:17} as const;
  const throttledDown={id:'kyiv',ms:14,mbps:110,upMbps:320} as const;
  const balanced={id:'cloud',ms:22,mbps:260,upMbps:250} as const;
  assert.equal(rankNodes([throttledUp,throttledDown,balanced])[0].id,'cloud');
});

test('skips local and unreachable nodes, discards warmup and probes sequentially',async()=>{
  const calls=new Map<string,number>();
  let active=0;
  const probed:string[]=[];
  const rows=await selectNode(new AbortController().signal,async id=>{
    assert.notEqual(id,'local');
    const i=calls.get(id)??0;
    calls.set(id,i+1);
    return id==='kyiv'?[1000,12,300,15][i]:id==='cloud'?40:null;
  },async id=>{
    assert.equal(active++,0);
    probed.push(id);
    await Promise.resolve();
    active--;
    return null;
  });
  assert.deepEqual(probed.sort(),['cloud','kyiv']);
  assert.deepEqual(rows[0],{id:'kyiv',ms:15,mbps:null});
});

test('cancellation stops selection before another download',async()=>{
  const controller=new AbortController();
  let calls=0;
  await assert.rejects(selectNode(controller.signal,async()=>5,async()=>{
    calls++;
    controller.abort();
    return null;
  }),{name:'AbortError'});
  assert.equal(calls,1);
});

test('rejects short and HTML samples, aborts the fixed file at the limit',async t=>{
  let stopped=false;
  const responses=[new Response('short'),new Response('bad',{headers:{'content-type':'text/html'}}),
    new Response(new Uint8Array(4*1024*1024))];
  t.mock.method(globalThis,'fetch',async (_url:URL,init:RequestInit)=>{
    init.signal?.addEventListener('abort',()=>{stopped=true});
    return responses.shift();
  });
  const signal=new AbortController().signal;
  assert.equal(await probeDownload('kyiv',signal),null);
  assert.equal(await probeDownload('kyiv',signal),null);
  stopped=false;
  assert.ok((await probeDownload('kyiv',signal))!>0);
  assert.equal(stopped,true);
});
