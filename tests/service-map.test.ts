import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countriesFor } from '../src/lib/server/service-map';
import { inWindow, validComplaint } from '../src/lib/service-data';
import { complaints } from '../src/lib/server/complaints';
import {day} from '../src/lib/outage-data';

test('country extraction uses provider location components without duplicating countries',()=>{
  assert.deepEqual(countriesFor('Cloudflare',['Beirut, Lebanon - (BEY)','Lagos, Nigeria - (LOS)','Lagos, Nigeria - (LOS)'],'Network'),['LB','NG']);
  assert.deepEqual(countriesFor('Cloudflare',['Paris, France - (CDG)'],'Network'),['FR']);
  assert.deepEqual(countriesFor('DigitalOcean',['AMS3','NYC1'],'Network'),['NL','US']);
  assert.deepEqual(countriesFor('Google Cloud',['europe-west2'],'Cloud'),['GB']);
  assert.deepEqual(countriesFor('Zoom',[],'Issues in United States'),['US']);
  assert.deepEqual(countriesFor('GitHub',['API'],'Problems in Europe'),[]);
});
test('active-only excludes resolved incidents, rolling window includes overlaps',()=>{
  const e={title:'',url:'',state:'',start:day,end:9.5*day,areas:[],details:[]};
  assert.equal(inWindow(e,10*day,0),false);
  assert.equal(inWindow(e,10*day,1),true);
  assert.equal(inWindow({...e,end:null},10*day,0),true);
  assert.equal(inWindow({...e,end:3*day},10*day,1),false);
});
test('local city reports accept known pairs only and deduplicate submissions',{skip:!!process.env.REDIS_URL},async()=>{
  assert.equal(validComplaint('constructor','Reddit'),false);
  assert.equal(validComplaint('Одеса','unknown'),false);
  const send=()=>complaints(new Request('http://localhost/',{method:'POST',body:JSON.stringify({city:'Одеса',service:'Reddit'})}));
  const rows=await send();
  assert.deepEqual(Object.keys(rows[0]).sort(),['at','city','service']);
  assert.equal(rows[0].city,'Одеса');
  await assert.rejects(send(),/уже прийнято/);
  assert.equal((await complaints()).length,1);
});

