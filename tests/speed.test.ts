import {test} from 'node:test';
import assert from 'node:assert/strict';
import {idleStats,chunkSize,MiB,modes,loadedGrade,score} from '../src/lib/performance';
import {summarize} from '../src/lib/server/speed-community';
import type {SpeedResult} from '../src/lib/contracts';
import {runSpeed} from '../src/lib/client';

test('fast Cloudflare downloads split the budget into bounded requests',async t=>{
 const sizes:number[]=[];
 t.mock.method(globalThis,'fetch',async (url:string)=>{
   const bytes=Number(new URL(url).searchParams.get('bytes'));
   if(bytes)sizes.push(bytes);
   return new Response(new Uint8Array(bytes));
 });
 const controller=new AbortController();
 const end=new Error('download finished');
 await assert.rejects(runSpeed(progress=>{
   if(progress.stage===2)throw end;
 },controller.signal,'adaptive','cloud',1,64,undefined,3),end);
 assert.equal(sizes.reduce((a,b)=>a+b,0),32*MiB);
 assert.ok(Math.max(...sizes)<=8*MiB);
});

test('idle samples preserve outages and break jitter pairs',()=>{
 assert.deepEqual(idleStats([10,12,null,100,104,107]),{attempts:6,responses:5,idle:100,jitter:3});
 assert.equal(idleStats([null,12,null]).idle,null);
 assert.equal(idleStats([10,null,10,10]).jitter,null);
});
test('adaptive requests observe limits',()=>{
 assert.equal(chunkSize(8*MiB,1,4*MiB),4*MiB);
 assert.equal(chunkSize(10,1000,MiB),65536);
 assert.equal(chunkSize(MiB,1500,MiB),MiB/2);
 assert.deepEqual(Object.fromEntries(Object.entries(modes).map(([key,m])=>[key,m.probes])),{quick:7,accurate:15,pro:30,eco:5,auto:10,adaptive:12,gigabit:15});
});
test('short and interrupted tests cannot earn a quality score',()=>{
 const stage={duration:2000,loadedCount:5,attempts:5,failed:0};
 const r={external:true,download:150,upload:40,idle:10,jitter:1,attempts:7,responses:7,downloadLatency:15,uploadLatency:40,stages:[stage,stage]} as SpeedResult;
 assert.equal(loadedGrade(r),'B');
 assert.equal(score(r),96);
 assert.equal(score({...r,interrupted:true}),null);
 stage.duration=700;
 assert.equal(score(r),null);
});
test('community requires 10 recent samples in one cohort',()=>{
 const data=Array.from({length:10},(_,i)=>({city:'Kyiv',name:'test',asn:1,day:1,mobile:false,download:i+10,upload:2}));
 assert.deepEqual(summarize(data,31),[]);
 assert.equal(summarize(data,30)[0].download,14.5);
 data[0].mobile=true;
 assert.deepEqual(summarize(data,30),[]);
});
