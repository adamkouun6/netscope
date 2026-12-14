import {test} from 'node:test';
import assert from 'node:assert/strict';
import {capabilities} from '../services/capabilities.mjs';
import {aggregate,invalidateAggregate} from '../src/lib/server/aggregate-cache';
import {steady,distribution,modes} from '../src/lib/performance';
import {shaper} from '../services/speed-node/shaper.mjs';
import {speedNode} from '../services/speed-node/server.mjs';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';

test('public, read-only local lab and admin capabilities',()=>{
 const local='127.0.0.1';
 assert.equal(capabilities({NET_SCOPE_MODE:'admin'},'0.0.0.0').mode,'public');
 assert.equal(capabilities({TRUST_PRIVATE_EDGE:'1'},local).lab,false);
 assert.equal(capabilities({LOCAL_LAB:'0'},local).lab,false);
 assert.equal(capabilities({NET_SCOPE_MODE:'public'},local).admin,false);
 assert.equal(capabilities({NET_SCOPE_MODE:'local'},local).lab,true);
 assert.equal(capabilities({NET_SCOPE_MODE:'local'},local).admin,false);
 assert.equal(capabilities({NET_SCOPE_MODE:'admin'},local).admin,true);
 assert.equal(capabilities({NET_SCOPE_MODE:'other'},local).lab,false);
});

test('one aggregation for 100 simultaneous reads with invalidation and retry',async()=>{
 const view='test:'+randomUUID();
 let builds=0;
 const calculate=async()=>({n:++builds});
 const rows=await Promise.all(Array.from({length:100},()=>aggregate(view,15,calculate)));
 assert.equal(builds,1);
 assert.ok(rows.every(row=>row.n===1));
 assert.equal((await aggregate(view,15,calculate)).n,1);
 await invalidateAggregate(view);
 await assert.rejects(aggregate(view,15,async()=>{throw Error('transient')}));
 assert.equal((await aggregate(view,15,calculate)).n,2);
});

test('statistics preserve low intervals, reject short series and distinguish steady windows',()=>{
 const window=[0,1,2,3,4,5,6,7,8,1000];
 const result=distribution(window)!;
 assert.equal(result.p50,4.5);
 assert.equal(result.p10,.9);
 assert.equal(result.trimmed,4.5);
 assert.ok(result.p90>100);
 assert.equal(distribution([3]),undefined);
 assert.equal(steady(window),false);
 assert.equal(steady(Array(10).fill(0)),false);
 assert.equal(steady(Array(10).fill(100)),true);
 assert.equal(steady(Array(5).fill(100)),false);
 assert.ok(modes.gigabit.cap*1048576*8/2>1000000000*modes.gigabit.seconds);
});

test('real shaped transfers support independent uplink and a simulated busy link',async t=>{
 const origin='http://127.0.0.1:3009';
 const node=speedNode('lviv',origin,16,shaper());
 node.listen(0,'127.0.0.1');
 await once(node,'listening');
 t.after(()=>{node.close();node.closeAllConnections()});
 const addr=node.address();
 assert.ok(addr&&typeof addr==='object');
 const base='http://127.0.0.1:'+addr.port;
 const suffix='?run='+randomUUID()+'&rate=100&delay=0&jitter=0&up=10&pattern=busy';
 const request=(path:string,init={})=>fetch(base+'/'+path+suffix,{headers:{origin},...init});
 assert.equal((await request('ping')).status,204);
 const upload=await request('upload',{method:'POST',body:new Uint8Array(262144)});
 assert.equal((await upload.json()).bytes,262144);
 const metrics=await (await request('metrics')).json();
 assert.equal(metrics.up.bytes,262144);
 assert.ok(metrics.up.ms>=390);
 assert.equal(metrics.down.bytes,0);
});
