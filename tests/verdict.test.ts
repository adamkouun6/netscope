import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rate,verdict,verdictInput,failRate,type VerdictInput,type Activity,type Level} from '../src/lib/verdict';
import type {SpeedResult} from '../src/lib/contracts';

const base:VerdictInput={download:100,upload:18,idle:48,jitter:5,bloat:10,failRate:0};
const level=(activity:Activity,change:Partial<VerdictInput>={})=>rate(activity,{...base,...change}).level;

test('a typical home line is good for gaming, calls and 4K',()=>{
 const v=verdict(base);
 assert.equal(v.gaming.level,'good');
 assert.equal(v.calls.level,'good');
 assert.equal(v.video4k.level,'good');
 assert.equal(v.streaming.level,'good');
 assert.equal(v.cloudGaming.level,'borderline');
 assert.deepEqual(v.cloudGaming.reasons,['idle']);
});

test('single weak metrics make the activity poor',()=>{
 assert.equal(level('calls',{upload:1}),'poor');
 assert.equal(level('gaming',{jitter:40}),'poor');
 assert.equal(level('gaming',{bloat:150}),'poor');
 assert.equal(level('gaming',{failRate:0.02}),'poor');
 assert.deepEqual(rate('gaming',{...base,bloat:150}).reasons,['bloat']);
});

test('missing measurements are unknown, never good',()=>{
 assert.equal(level('gaming',{jitter:null}),'unknown');
 assert.equal(level('calls',{jitter:null}),'unknown');
 assert.equal(level('cloudGaming',{jitter:null}),'unknown');
 assert.equal(level('gaming',{failRate:null}),'unknown');
 assert.equal(level('video4k',{download:Number.NaN}),'unknown');
 // Metrics an activity does not use do not affect it.
 assert.equal(level('video4k',{jitter:null,idle:null}),'good');
 assert.equal(level('streaming',{download:null}),'good');
});

function edges(activity:Activity,good:Partial<VerdictInput>,borderline:Partial<VerdictInput>,poor:Partial<VerdictInput>[]){
 const start={...base,...good};
 assert.equal(rate(activity,start).level,'good',activity+' good edge');
 assert.equal(rate(activity,{...start,...borderline}).level,'borderline',activity+' borderline edge');
 for(const change of poor){
   const out:Level=rate(activity,{...start,...change}).level;
   assert.equal(out,'poor',activity+' '+JSON.stringify(change));
 }
}

test('values exactly on the thresholds',()=>{
 edges('gaming',{download:3,upload:1,idle:50,jitter:15,bloat:30,failRate:0},{idle:100,jitter:30,bloat:60,failRate:0.01},
   [{download:2.99},{upload:0.99},{idle:100.1},{jitter:30.1},{bloat:60.1},{failRate:0.0101}]);
 for(const one of [{idle:50.1},{jitter:15.1},{bloat:30.1},{failRate:0.001}])
   assert.equal(level('gaming',{download:3,upload:1,idle:50,jitter:15,bloat:30,failRate:0,...one}),'borderline',JSON.stringify(one));

 // Cloud gaming: idle 80 is already poor (strictly below 80 is borderline).
 edges('cloudGaming',{download:25,idle:40,jitter:15,bloat:30},{idle:79.9,jitter:30,bloat:60},
   [{download:24.9},{idle:80},{jitter:30.1},{bloat:60.1}]);
 assert.equal(level('cloudGaming',{download:25,idle:40.1,jitter:15,bloat:30}),'borderline');

 edges('calls',{download:3.8,upload:3.8,idle:60,jitter:15,failRate:0.001,bloat:30},
   {download:1.5,upload:1.5,idle:100,jitter:30,failRate:0.01,bloat:60},
   [{download:1.49},{upload:1.49},{idle:100.1},{jitter:30.1},{failRate:0.0101},{bloat:60.1}]);
 assert.equal(level('calls',{download:3.79}),'borderline');
 assert.equal(level('calls',{failRate:0.0011}),'borderline');

 edges('video4k',{download:25},{download:15},[{download:14.9}]);
 assert.equal(level('video4k',{download:24.9}),'borderline');
 edges('streaming',{upload:8},{upload:6},[{upload:5.9}]);
 assert.equal(level('streaming',{upload:7.9}),'borderline');
});

test('inputs come from a speed result: bloat and failed idle probes',()=>{
 const stage=(attempts:number,failed:number)=>({attempts,failed}) as NonNullable<SpeedResult['stages']>[number];
 const r={download:100,upload:18,idle:20,jitter:5,downloadLatency:45,uploadLatency:30,attempts:10,responses:9,
   stages:[stage(40,1),stage(50,0)]} as SpeedResult;
 const input=verdictInput(r);
 assert.equal(input.bloat,25);
 assert.equal(input.failRate,1/10);
 // Probes that time out under load do not count: they measure the test's own queue.
 assert.equal(verdictInput({...r,stages:[stage(40,12),stage(50,9)]}).failRate,1/10);
 assert.equal(verdictInput({...r,uploadLatency:null}).bloat,null);
 assert.equal(verdictInput({...r,idle:null}).bloat,null);
 assert.equal(failRate({attempts:0,responses:0}),null);
 assert.equal(failRate({attempts:10,responses:10}),0);
 assert.equal(failRate({attempts:10,responses:12}),0);
});

test('a fast line with load-probe timeouts is not limited for games and calls',()=>{
 const stage=(attempts:number,failed:number)=>({attempts,failed}) as NonNullable<SpeedResult['stages']>[number];
 const r={download:395.7,upload:403.6,idle:12.5,jitter:2,downloadLatency:30,uploadLatency:28,attempts:20,responses:20,
   stages:[stage(90,6),stage(90,5)]} as SpeedResult;
 const v=verdict(verdictInput(r));
 assert.equal(v.gaming.level,'good');
 assert.equal(v.calls.level,'good');
});
