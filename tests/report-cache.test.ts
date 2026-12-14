import assert from 'node:assert/strict';
import {test} from 'node:test';
import {reportCache} from '../src/lib/server/report-cache';

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const snapshot=(at:number,available=true)=>({at,feeds:[{available}]});

test('cold requests share a load, fresh reads skip it and stale reads do not wait',async()=>{
  let time=1000,calls=0;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve});
  const read=reportCache('test-report-refresh',async at=>{
    if(++calls===2)await gate;
    return snapshot(at);
  },()=>time);
  const first=await Promise.all([read(),read(),read()]);
  assert.equal(calls,1);
  time+=110000;
  assert.deepEqual(await read(),first[0]);
  assert.equal(calls,1);
  time+=10000;
  assert.deepEqual(await Promise.all([read(),read()]),first.slice(0,2));
  assert.equal(calls,2);
  release();
  await tick();
  assert.equal((await read()).at,time);
});

test('total source failure backs off without extending the four minute limit',async()=>{
  let time=1000,calls=0;
  const read=reportCache('test-report-expiry',async at=>snapshot(at,++calls===1),()=>time);
  const first=await read();
  time+=120000;
  assert.deepEqual(await read(),first);
  await tick();
  time+=1000;
  assert.deepEqual(await read(),first);
  assert.equal(calls,2);
  time=241000;
  assert.deepEqual(await read(),snapshot(time,false));
  assert.equal(calls,3);
});

test('a rejected background refresh can recover',async()=>{
  let time=1000,calls=0;
  const read=reportCache('test-report-retry',async at=>{
    if(++calls===2)throw Error('offline');
    return snapshot(at);
  },()=>time);
  await read();
  time+=120000;
  assert.equal((await read()).at,1000);
  await tick();
  time+=31000;
  await read();
  await tick();
  assert.equal((await read()).at,time);
});
