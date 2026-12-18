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

import {selectionBudget} from '../src/lib/node-selection';
import {compareNodes} from '../src/lib/client';
import {ids,endpoints,nodeCity} from '../src/lib/nodes';
test('Comparison budgets include upload, skip failed downloads and respect eco and cancellation',async t=>{
  const nodes=ids.filter(id=>id!=='local').map(id=>({id,...endpoints(id)!}));
  let available=0,failDown=false;
  t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
    const row=nodes.find(n=>[n.down,n.up,n.echo].some(x=>String(url).startsWith(x)))!;
    const headers={'x-netscope-city':nodeCity(row.id)||'','cf-meta-upload-bytes':'2097152'};
    if(nodes.indexOf(row)>=available)return new Response(null,{status:503});
    if(init.method==='POST'||String(url)===row.echo)return new Response(null,{headers});
    return failDown?new Response(null,{status:500}):new Response(new Uint8Array(4*1048576),{headers});
  });
  const controller=new AbortController();
  for(available=0;available<=4;available++)for(const options of [undefined,{eco:true},{eco:false}]){
    const usage={download:0,upload:0};
    await compareNodes(controller.signal,options,usage);
    assert.equal((usage.download+usage.upload)/1048576,selectionBudget(!!options?.eco,available));
  }
  failDown=true;
  const usage={download:0,upload:0};
  await compareNodes(controller.signal,{},usage);
  assert.equal(usage.upload,0);
  controller.abort();
  await assert.rejects(compareNodes(controller.signal,{},usage),{name:'AbortError'});
});

import {shortlist,quickShortlist} from '../src/lib/node-selection';
test('no node is favoured: a slow-ping Cloudflare stays out of the shortlist',()=>{
  const rows=[{id:'kyiv',ms:13,mbps:null},{id:'hosting',ms:54,mbps:null},{id:'lon',ms:51,mbps:null},
    {id:'fra',ms:52,mbps:null},{id:'cloud',ms:66,mbps:null}] as const;
  assert.deepEqual(shortlist([...rows]).map(r=>r.id),['kyiv','lon','fra']);
  assert.deepEqual(shortlist([...rows],null,quickShortlist).map(r=>r.id),['kyiv','lon']);
});
test('quick pre-test selection: two nodes probed both ways, budget matches',async t=>{
  const nodes=ids.filter(id=>id!=='local').map(id=>({id,...endpoints(id)!}));
  let posts=0;
  t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
    const row=nodes.find(n=>[n.down,n.up,n.echo].some(x=>String(url).startsWith(x)))!;
    const headers={'x-netscope-city':nodeCity(row.id)||''};
    if(init.method==='POST'){posts++;return new Response(null,{headers:{...headers,'cf-meta-upload-bytes':'2097152'}})}
    if(String(url)===row.echo)return new Response(null,{headers});
    return new Response(new Uint8Array(4*1048576),{headers});
  });
  const usage={download:0,upload:0};
  const rows=await compareNodes(new AbortController().signal,{quick:true},usage);
  assert.equal(posts,quickShortlist);
  assert.equal((usage.download+usage.upload)/1048576,selectionBudget(false,undefined,true));
  assert.equal(rows.filter(r=>r.mbps!==null).length,quickShortlist);
});

test('a node that throttles upload loses the quick selection to a balanced nearby one',()=>{
  const hosting={id:'hosting',ms:47,mbps:400,upMbps:18} as const;
  const kyiv={id:'kyiv',ms:13,mbps:285,upMbps:123} as const;
  assert.equal(rankNodes([hosting,kyiv])[0].id,'kyiv');
  assert.equal(rankNodes([{...hosting,upMbps:undefined},{...kyiv,upMbps:undefined}])[0].id,'hosting');
});
