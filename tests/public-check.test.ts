import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkSite} from '../infra/operations/public-check.mjs';

test('independent outage checks reject a broken redirect and stale analytics',async()=>{
 const responses:Record<string,Response>={
  '/readyz':Response.json({ready:true}),
  '/privacy':new Response(null,{status:308,headers:{location:'https://netscope.org.uk/'}}),
  '/':new Response('NetScope'),
  '/analytics/status.json':Response.json({checked:'2001-01-01'}),
  '/speed':new Response('Error',{status:503})
 };
 const results=await checkSite(async url=>responses[new URL(String(url)).pathname],async()=>{});
 assert.deepEqual(results.map((v:{ok:boolean})=>v.ok),[true,false,true,false,false]);
});
