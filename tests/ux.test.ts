import test from 'node:test';
import assert from 'node:assert/strict';
import {assess} from '../src/components/quality';
import {tips} from '../src/components/guide';
import {pages} from '../src/lib/site';
import type {SpeedResult} from '../src/lib/contracts';

const stage={duration:5000,loadedCount:10,failed:0,attempts:20};
const good={external:true,download:100,upload:50,downloadLatency:32,uploadLatency:24,idle:15,jitter:2,attempts:10,responses:10,stages:[stage,stage]} as SpeedResult;
test('Every public tool has its own explanation',()=>{
 assert.deepEqual(Object.keys(tips).sort(),Object.keys(pages).sort());
 assert.equal(new Set(Object.values(tips)).size,Object.keys(pages).length);
});
test('Do not rate incomplete or loopback runs',()=>{
 for(const change of [{external:false},{interrupted:true},{stages:undefined},{idle:null},{uploadLatency:null}]){
   assert.equal(assess({...good,...change}),null);
 }
});
test('Explain loaded latency and preserve unknown jitter',()=>{
 assert.equal(assess(good)?.issue,null);
 assert.equal(assess(good)?.summary,'good');
 assert.equal(assess({...good,uploadLatency:150})?.issue,'load');
 assert.equal(assess({...good,jitter:null})?.verdicts.gaming.level,'unknown');
 assert.equal(assess({...good,jitter:null})?.summary,'partial');
 assert.equal(assess({...good,jitter:35})?.issue,'jitter');
 assert.equal(assess({...good,download:4})?.issue,'limit');
 assert.equal(assess({...good,responses:8})?.issue,'failures');
});
