import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ranking, matchText, type Dataset} from '../src/lib/analytics';

const data:Dataset=JSON.parse(readFileSync('public/analytics/speed.json','utf8'));
test('Ukraine samples cover all regions and reconcile with world totals',()=>{
  assert.equal(new Set(data.areas.map(a=>a.id)).size,27);
  for(const mode of ['fixed','mobile'] as const){
    const ua=data.world.find(x=>x.id==='UA')![mode]!;
    assert.equal(data.areas.reduce((sum,r)=>sum+(r[mode]?.[0]??0),0),ua[0]);
    for(const i of [1,2,3]){
      const average=data.areas.reduce((s,r)=>s+(r[mode]?r[mode][i]*r[mode][0]:0),0)/ua[0];
      assert.ok(Math.abs(average-ua[i])<=(i===3?.1:.01));
    }
  }
});
test('latency ranks ascending, speed descending, no rank below minimum',()=>{
  const rows=[99,100,200,300].map((n,i)=>({name:String(i),id:String(i),fixed:[n,i,i,i===2?1:i] as [number,number,number,number],mobile:null}));
  assert.deepEqual(ranking(rows,'fixed',3).map(r=>r.rank),[1,1,3,null]);
  assert.equal(ranking(rows,'fixed',1)[0].id,'3');
  assert.ok(ranking(rows,'mobile',1).every(r=>!r.rank));
  assert.ok(matchText('Київська область',' КИЇВ '));
});

import {compare,detectCity,nearest,regionOf} from '../src/lib/compare';
import type {SpeedResult,Identity} from '../src/lib/contracts';
test('only external tests can be compared to sufficient matching samples',()=>{
  const ref={id:'X',name:'X',fixed:[100,200,50,3],mobile:[99,80,10,4]} as Dataset['areas'][number];
  const result={download:225,upload:40,external:true} as SpeedResult;
  assert.equal(compare(result,ref,'fixed',1),12.5);
  assert.equal(compare(result,ref,'fixed',2),-20);
  assert.equal(compare(result,ref,'mobile',1),null);
  assert.equal(compare({...result,external:false},ref,'fixed',1),null);
  assert.equal(compare(null,ref,'fixed',2),null);
});
test('city suggestions are Ukrainian, bounded and connected to region ids',()=>{
  const profile={countryCode:'UA',city:'Dnipro',lat:48.46,lon:35.06} as Identity;
  assert.equal(detectCity(profile),'Дніпро');
  assert.equal(nearest(profile),'Дніпро');
  assert.equal(nearest({...profile,countryCode:'DE'}),'');
  assert.equal(nearest({...profile,lat:0,lon:0}),'');
  for(const c of data.cities)assert.ok(data.areas.some(a=>a.id===regionOf[c.id]));
});
test('quarterly history reconciles across Ukraine and excludes market totals from operators',()=>{
 const ua=data.world.find(s=>s.id==='UA')!;
 assert.ok(Object.keys(ua.history!).length>=3);
 for(const [quarter,values] of Object.entries(ua.history!)){
   for(const i of [0,1])assert.equal(data.areas.reduce((s,a)=>s+(a.history![quarter][i]?.[0]??0),0),values[i]![0]);
 }
 const providers=JSON.parse(readFileSync('public/analytics/providers.json','utf8'));
 const names=providers[0].mobile.map((r:string[])=>r[0]);
 for(const name of ['Kyivstar','lifecell','Vodafone'])assert.ok(names.includes(name));
 assert.doesNotMatch(JSON.stringify(providers),/Market KPIs|All ISP/);
});
