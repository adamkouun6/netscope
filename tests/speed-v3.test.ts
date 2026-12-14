import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimate,latencyV3,phaseBudget,ramp,runPool,type Grow} from '../src/lib/speed-v3';
import {MiB} from '../src/lib/performance';
import {selectNode,shortlist} from '../src/lib/node-selection';

test('v3 samples twenty equal windows without inflating short or stalled runs',()=>{
 const points=Array.from({length:101},(_,i)=>({ms:i*100,bytes:1250000*i}));
 const result=estimate(points)!;
 assert.equal(result.slices.length,20);
 assert.equal(result.trimmed,100);
 assert.equal(estimate(points.slice(0,40)),undefined);
 assert.equal(estimate(points.filter((_,i)=>i<20||i>30)),undefined);
 assert.equal(estimate(points.map(p=>({...p,bytes:Math.min(p.bytes,50000000)}))),undefined);
 const slow=points.map(p=>({...p,bytes:Math.max(0,p.bytes-8750000)}));
 assert.equal(estimate(slow)?.trimmed,100);
});
test('minimum, median and mean adjacent absolute difference stay separate',()=>{
 const r=latencyV3([10,16,17,null,25,26]);
 assert.equal(r.minimum,10);assert.equal(r.idle,17);assert.equal(r.jitter,8/3);
 assert.equal(latencyV3([null,10,null]).minimum,null);
});
test('ramp grows only in first half, stops on plateau, respects budget',()=>{
 const s=ramp(10,6);
 assert.equal(s.update(1000,50000000),4);
 assert.equal(s.update(2000,100000000),4);
 assert.equal(s.update(3000,200000000),4);
 const f=ramp(10,6);
 assert.equal(f.update(1000,50000000),4);
 assert.equal(f.update(2000,120000000),6);
 assert.equal(ramp(10,6).update(5000,50000000),2);
 assert.equal(phaseBudget(125000000,1000,10,1280*MiB),1280*MiB);
 assert.equal(phaseBudget(100000000,1000,10,8*MiB),8*MiB);
});
test('pool waits for added requests and propagates failures',async()=>{
 let grow!:Grow;
 const pending:(()=>void)[]=[];
 const pool=runPool(2,()=>new Promise<void>(resolve=>pending.push(resolve)),g=>{grow=g});
 grow(4);grow(3);
 assert.equal(pending.length,4);
 pending.forEach(done=>done());
 await pool;
 grow(6);assert.equal(pending.length,4);
 await assert.rejects(runPool(1,async()=>{throw Error('failed')}),/failed/);
});
test('geography breaks close races, eco skips downloads, full selection probes at most three',async()=>{
 assert.equal(shortlist([{id:'kyiv',ms:11,mbps:null},{id:'lon',ms:10,mbps:null}],{lat:50,lon:30})[0].id,'kyiv');
 const signal=new AbortController().signal;
 let n=0;
 const probe=async()=>++n;
 await selectNode(signal,async()=>20,probe,{eco:true});
 assert.equal(n,0);
 await selectNode(signal,async()=>20,probe,{});
 assert.equal(n,3);
});
