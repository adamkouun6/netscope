import test from 'node:test';
import assert from 'node:assert/strict';
import {emptySnapshot,runRound} from '../src/lib/server/geo-monitor';
import {catalog} from '../src/lib/service-signals';
import {geoTtl,regions} from '../src/lib/geo-availability';
import type {RegionResult} from '../src/lib/geo-availability';
import {ApiFailure} from '../src/lib/server/base';

const names=Object.keys(catalog);
const measure=async(name:string)=>({host:catalog[name].host,at:123,rows:[]});
const save=async()=>{};
const now=()=>123;
test('One round covers the full catalog once and publishes partial results',async()=>{
 const s={...emptySnapshot(),started:123};
 const calls:string[]=[];
 let writes=0;
 await runRound(s,async()=>{writes++},async()=>56,async name=>{
   calls.push(name);
   return measure(name);
 },now);
 assert.deepEqual(calls.sort(),names.slice().sort());
 assert.equal(writes,15);
 assert.equal(s.phase,'ready');
 assert.equal(Object.keys(s.results).length,14);
});
test('Insufficient or unavailable quota never starts a round',async()=>{
 for(const quota of [async()=>55,async()=>{throw Error()}]){
   let calls=0;
   const s=emptySnapshot();
   await runRound(s,save,quota,async name=>{calls++;return measure(name)},now);
   assert.equal(calls,0);
   assert.ok(['quota','failed'].includes(s.phase));
 }
});
test('429 pauses the queue without reissuing requests',async()=>{
 const s=emptySnapshot();
 let calls=0;
 await runRound(s,save,async()=>250,async()=>{calls++;throw new ApiFailure(429,'quota')},now);
 assert.equal(s.phase,'quota');
 assert.ok(calls<=4);
});
test('Failure preserves the last measurement and does not stop other sites',async()=>{
 const s={...emptySnapshot(),started:122};
 const old={...await measure(names[0]),at:90};
 s.results[names[0]]=old;
 await runRound(s,save,async()=>250,async name=>{
   if(name===names[0])throw Error();
   return measure(name);
 },now);
 assert.equal(s.phase,'failed');
 assert.equal(s.results[names[0]],old);
 assert.equal(Object.keys(s.results).length,14);
});
test('Every rolling hour fits the quota, including up to 110s batch jitter',()=>{
 assert.equal(geoTtl,960);
 assert.equal(Math.ceil((3600+110)/geoTtl)*regions.length*names.length,224);
 assert.equal(Math.ceil((3600+110)/geoTtl)*(regions.length*names.length+1),228);
});
test('Instagram retries only an inconclusive UA check and protects three future rounds',async()=>{
 for(const [left,code,expected] of [[168,null,0],[169,null,1],[200,403,0],[200,200,0]] as const){
   const state={...emptySnapshot(),started:122};
   let calls=0;
   const ua:RegionResult=code===null?{cc:'UA',ms:null,code,state:'unknown',reason:'timeout'}:
       {cc:'UA',ms:100,code,state:code===200?'ok':'limited'};
   await runRound(state,save,async()=>left,async name=>({
     host:catalog[name].host,at:123,rows:name==='Instagram'?[ua]:[]
   }),now,async()=>{
     calls++;
     return {at:124,row:{cc:'UA',state:'ok',ms:25,code:200}};
   });
   assert.equal(calls,expected);
   if(expected){
     assert.equal(ua.code,200);
     assert.equal(ua.reason,undefined);
     assert.deepEqual(ua.retry,{at:124,first:'timeout'});
   }
 }
});
