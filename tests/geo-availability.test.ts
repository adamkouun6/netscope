import test from 'node:test';
import assert from 'node:assert/strict';
import {geoAvailability,normalize,siteHost} from '../src/lib/server/geo-availability';
import {availabilitySummary,geoTtl,regions} from '../src/lib/geo-availability';
import {catalog} from '../src/lib/service-signals';

const target='diia.gov.ua';
function measurement(codes:number[]){
 return {type:'http',status:'finished',target,results:codes.map((statusCode,i)=>({
   probe:{country:regions[i]},result:{status:'finished',statusCode,timings:{total:15.8},headers:{'set-cookie':'private'}}
 }))};
}
test('Only catalog entries can trigger checks, and the catalog fits the hourly quota',()=>{
 for(const name of ['constructor','__proto__','unknown','diia.gov.ua',null,{}])assert.throws(()=>siteHost(name));
 assert.equal(siteHost('Дія'),target);
 assert.equal(siteHost('Instagram'),'www.instagram.com');
 assert.ok(Math.ceil(3600/geoTtl)*regions.length*Object.keys(catalog).length<=250);
});
test('Failures retain categories but not raw probe data',()=>{
 const data={...measurement([]),results:[
   {probe:{country:'UA'},result:{status:'failed',failureSource:'target',rawOutput:'Request timed out while establishing the TCP connection.'}},
   {probe:{country:'PL'},result:{status:'in-progress'}},
   {probe:{country:'DE'},result:{status:'failed',failureSource:'resolver'}}
 ]};
 const report=normalize(data,target,1);
 assert.deepEqual(report.rows.map(r=>r.reason),['timeout','pending','resolver','missing']);
 assert.ok(!JSON.stringify(report).includes('TCP'));
});
test('A denied or missing check is not a server outage',()=>{
 const res=normalize(measurement([403,429,301]),target,1);
 assert.deepEqual(res.rows.map(r=>r.state),['limited','limited','redirect','missing']);
 assert.equal(availabilitySummary(res.rows),'redirect');
 assert.equal(res.rows[0].ms,16);
 assert.ok(!JSON.stringify(res).includes('private'));
 assert.throws(()=>normalize(measurement([200]),'another.org',1));
});
test('Multiple server errors and partial coverage are separate outcomes',()=>{
 const grade=(...codes:number[])=>availabilitySummary(normalize(measurement(codes),target,0).rows);
 assert.equal(grade(200,301,200,204),'redirect');
 assert.equal(grade(301,302,307,308),'redirect');
 assert.equal(grade(200,200,200,204),'all');
 assert.equal(grade(500,503,502,200),'widespread');
 assert.equal(grade(200,502),'mixed');
 assert.equal(grade(0,0,0,0),'partial');
});
test('Concurrent calls share one measurement',async t=>{
 const calls:string[]=[];
 t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
   calls.push(url);
   if(init.method==='POST'){
     const req=JSON.parse(String(init.body));
     assert.equal(req.target,target);
     assert.equal(req.measurementOptions.request.method,'GET');
     assert.deepEqual(req.locations.map((l:{country:string})=>l.country),regions);
     return Response.json({id:'test'});
   }
   return Response.json(measurement([200,200,200,200]));
 });
 const [a,b]=await Promise.all([geoAvailability('Дія'),geoAvailability('Дія')]);
 assert.deepEqual(a,b);
 assert.equal(calls.length,2);
});

test('Each landing page is measured directly in a single four-country job',async t=>{
 const expected:Record<string,string>={
   'Приват24':'next.privat24.ua/',
   lifecell:'www.lifecell.ua/uk/',
   'Vodafone Україна':'www.vodafone.ua/',
   'Укрпошта':'www.ukrposhta.ua/ua',
   YouTube:'www.youtube.com/',
   Steam:'store.steampowered.com/',
   Zoom:'www.zoom.com/'
 };
 const targets:string[]=[];
 t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
   if(init.method==='POST'){
     const req=JSON.parse(String(init.body));
     assert.equal(req.measurementOptions.protocol,'HTTPS');
     assert.equal(req.measurementOptions.request.method,'HEAD');
     assert.deepEqual(req.locations,regions.map(country=>({country,limit:1})));
     const id=String(targets.push(req.target)-1);
     assert.equal(req.target+req.measurementOptions.request.path,Object.values(expected)[Number(id)]);
     return Response.json({id});
   }
   const target=targets[Number(url.split('/').at(-1))];
   return Response.json({...measurement([301,200,200,200]),target});
 });
 const results=await Promise.all(Object.keys(expected).map(geoAvailability));
 assert.equal(targets.length,7);
 assert.deepEqual(results.map(r=>r.host+r.path),Object.values(expected));
 assert.ok(results.every(r=>availabilitySummary(r.rows)==='redirect'));
});
