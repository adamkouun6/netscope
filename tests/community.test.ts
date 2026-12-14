import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCommunity} from '../src/lib/server/community-feed';
import {inWindow,reportServices,validComplaint,communityNames} from '../src/lib/service-data';
const now=Date.UTC(2026,11,12);
const report={id:[0,'one'],kind:[0,'report'],serviceId:[0,'steam'],at:[0,now-1000],geo:[0,{countryCode:[0,'UA'],city:[0,'not shared']}],problem:[0,{id:[0,'login']}]};
function page(rows:unknown[]){
  const data={serviceId:[0,'steam'],seed:[1,rows.map(r=>[0,r])]};
  return '<astro-island component-url="/_astro/buzz-feed.demo.js" props="'+JSON.stringify(data).replaceAll('"','&quot;')+'">';
}
test('community samples are deduplicated, anonymous, never active incidents',()=>{
  const rows=parseCommunity(page([report,report,{...report,serviceId:[0,'youtube'],id:[0,'two']}]),'Steam',now);
  assert.equal(rows.length,1);
  assert.equal(rows[0].community,true);
  assert.deepEqual(rows[0].areas,['UA']);
  assert.equal(JSON.stringify(rows).includes('not shared'),false);
  assert.equal(inWindow(rows[0],now,0),false);
  assert.equal(inWindow(rows[0],now,1),true);
});
test('unknown country stays unlocated, broken feeds are not empty feeds',()=>{
  assert.deepEqual(parseCommunity(page([{...report,geo:null}]),'Steam',now)[0].areas,[]);
  assert.deepEqual(parseCommunity(page([]),'Steam',now),[]);
  assert.throws(()=>parseCommunity(page([report]),'Telegram',now));
  assert.throws(()=>parseCommunity('<html/>','Steam',now));
});
test('local filters and submission share one catalog without duplicate names',()=>{
  assert.equal(new Set(reportServices).size,reportServices.length);
  for(const service of [...communityNames,'Дія','Розетка (ROZETKA)','Нова пошта','Укрзалізниця','Київ Цифровий'])
    assert.ok(validComplaint('Дніпро',service));
});
