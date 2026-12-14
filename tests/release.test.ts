import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metadataFor,pages,pathFor,routeKey,origin} from '../src/lib/site';
import {reliability} from '../src/lib/performance';
import type {SpeedResult} from '../src/lib/contracts';
import sitemap from '../src/app/sitemap';
test('page links round trip with unique canonical titles and no private routes',()=>{
 const titles=new Set();
 for(const key of Object.keys(pages)){
  const path=pathFor(key),meta=metadataFor(key);
  assert.equal(routeKey(path),key);
  assert.equal(meta.alternates.canonical,origin+path);
  assert.equal(meta.openGraph.url,origin+path);
  assert.ok(meta.description.length>35);
  titles.add(meta.title);
 }
 assert.equal(titles.size,Object.keys(pages).length);
 assert.ok(!sitemap().some(p=>/admin|servers|partner|api\//.test(p.url)));
});
test('sample sufficiency depends on both directions and tab activity',()=>{
 const good={duration:5200,loadedCount:12,failed:0};
 const r={attempts:10,responses:10,idle:15,stages:[good,good]} as SpeedResult;
 assert.equal(reliability(r),'sampled');
 assert.equal(reliability({...r,interrupted:true}),'limited');
 good.failed=1;
 assert.equal(reliability(r),'short');
 good.loadedCount=2;
 assert.equal(reliability(r),'limited');
});
