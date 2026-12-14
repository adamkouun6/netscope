import test from 'node:test';
import assert from 'node:assert/strict';
import {downHours} from '../src/lib/server/service-signals';
import {surge,tileData} from '../src/lib/outage-tiles';
import type {ServiceReport} from '../src/lib/service-data';

test('hourly trend must reconcile with reported total',()=>{
 const bars=Array.from({length:24},(_,i)=>({count:i===23?3:0}));
 const html="data-trend-ranges='"+JSON.stringify({24:{hours:24,bars}})+"'";
 assert.deepEqual(downHours(html,3),bars.map(b=>b.count));
 assert.equal(downHours(html,4),undefined);
 assert.equal(downHours("data-trend-ranges='broken'",0),undefined);
});
test('surge requires enough reports and exceeds three times baseline',()=>{
 const before=Array(22).fill(1);
 assert.equal(surge([...before,3,3]),false);
 assert.equal(surge([...before,3,4]),true);
 assert.equal(surge([...Array(22).fill(0),2,2]),false);
 assert.equal(surge([10,10]),false);
});
test('ongoing incident can predate chart and stale feeds give no data',()=>{
 const at=Date.now();
 const report:ServiceReport={at,feeds:[{name:'Zoom',available:true,events:[
 {start:at-90000000,end:null,title:'incident',url:'',areas:[],details:[],state:'open'}
 ]}]};
 const tile=tileData('Zoom',report,undefined,at);
 assert.equal(tile.active,1);
 assert.equal(tile.count,0);
 assert.equal(tileData('Zoom',report,undefined,at+900000).count,null);
 assert.equal(tileData('Steam',report,undefined,at).points,undefined);
});
