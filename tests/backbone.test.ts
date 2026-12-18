import {test} from 'node:test';
import assert from 'node:assert/strict';
import {geantLines,cities,km} from '../src/lib/backbone';
import {decodeGeant,metroLines,backbone,retnLines} from '../src/lib/server/backbone';

test('RETN keeps only domestic intercity pairs, including missing RTT without assuming outage',()=>{
 const edge=(name:string,weight?:number)=>({geometry:{type:'LineString'},properties:{name,weight}});
 const rows=retnLines({features:[edge('UA.KIV-UA.LVI',6.33),edge('UA.LVI-UA.KIV'),
   edge('UA.KIV-UA.KIV',.5),edge('UA.LVI-PL.WAW',7),edge('UA.KIV-UA.XXX',3),edge('UA.HRK-UA.DNK',-1)]});
 assert.deepEqual(rows.map(r=>[r.id,r.rtt,r.state]),[['DNK:HRK',null,'unknown'],['KIV:LVI',6.33,'unknown']]);
});

test('atlas matches every GEANT link to cities and preserves missing readings',async()=>{
 for(const l of geantLines)assert.ok(cities[l.a]&&cities[l.b]&&l.a!==l.b);
 assert.ok(km([30.52,50.45],[28.83,47.01])>390);
 const line=decodeGeant(geantLines[0],['up','dark_blue','purple','grey']);
 assert.deepEqual([line.state,line.capacity,line.load,line.peak],['up',100,'0–20','0–10']);
 assert.equal(decodeGeant(line,[]).capacity,null);
 await assert.rejects(backbone('other'),/Невідома/);
});

test('atlas groups parallel links across a metro pair and excludes internal traffic',()=>{
 const link={type:'backbone',a:{pop:'a'},b:{pop:'b'},capacityGbps:100,metrics:{status:'up',utilIn:0.1,utilOut:0.3,lastUpdated:'2026-12-14T00:00:00Z'}};
 const rows=metroLines({generatedAt:'',pops:[{code:'a',metro:'WAW'},{code:'b',metro:'FRA'}],links:[link,
 {...link,a:link.b,b:link.a,metrics:{...link.metrics,status:'down'}},{...link,b:link.a}]},null);
 assert.equal(rows.length,1);
 const [r]=rows;
 assert.deepEqual([r.count,r.active,r.state,r.capacity,r.load],[2,1,'degraded',200,'25–40']);
});
