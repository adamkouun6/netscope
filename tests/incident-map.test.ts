import assert from 'node:assert/strict';
import {test} from 'node:test';
import {regionId, intersect, radarShares} from '../src/lib/incident-map';
import {day} from '../src/lib/outage-data';
import regions from '../src/lib/regions.json';
import world from '../src/lib/world.json';

test('Ukraine geography separates the city and oblast and includes Crimea',()=>{
  assert.equal(regions.length,27);
  assert.equal(new Set(regions.map(s=>s.id)).size,27);
  assert.equal(regionId('Kiev City'),'UA-30');
  assert.equal(regionId('Kyiv Oblast'),'UA-32');
  assert.equal(regionId('Crimea'),'UA-43');
  assert.equal(regionId("Khmel'nyts'kyy"),'UA-68');
  assert.equal(regionId('Unknown'),null);
  assert.equal(world.filter(s=>s.id==='UA').length,1);
});
test('overlap includes prior signals but excludes past and future events',()=>{
  const events=[[1,9.5],[1,8],[9.5,10],[11,12]].map(([start,end])=>({id:'UA',label:'',link:'',source:'',start:start*day,end:end*day}));
  assert.deepEqual(intersect(events,10*day,1),[events[0],events[2]]);
});
test('Radar accepts only valid country percentages',()=>{
  const rows=[['UA','0.15'],['ZZ','101'],['DE',''],['FRA','4']].map(([targetCountryAlpha2,value])=>({targetCountryAlpha2,value}));
  assert.deepEqual(radarShares(rows),{UA:0.15});
  assert.throws(()=>radarShares(rows.slice(1)));
});
test('world map polygon segments do not cross the antimeridian',()=>{
  for(const shape of world)for(const ring of shape.d.split('Z')){
    const xs=Array.from(ring.matchAll(/[ML]([0-9.-]+) /g),m=>Number(m[1]));
    assert.ok(Math.max(...xs)-Math.min(...xs)<600,shape.id);
  }
});
