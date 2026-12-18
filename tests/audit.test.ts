import test from 'node:test';
import assert from 'node:assert/strict';
import {mailExchangers} from '../src/lib/server/lookup';
import {dnsblSummary} from '../src/lib/client';
import {tileData} from '../src/lib/outage-tiles';
import {initialBudget} from '../src/lib/performance';
import {pages} from '../src/lib/site';
import en from '../src/components/en.json';
import {GET,POST} from '../src/app/api/[tool]/route';

test('public handlers reject lab tools independently of the incoming URL',async()=>{
  const previous=process.env.NET_SCOPE_MODE;
  process.env.NET_SCOPE_MODE='public';
  try{
    for(const tool of ['speed-session','download','upload']){
      const handler=tool==='download'?GET:POST;
      const res=await handler(new Request('http://localhost/api/test',{headers:{'x-netscope-lab':'1'}}),{params:Promise.resolve({tool})});
      assert.equal(res.status,404);
      assert.match(res.headers.get('cache-control')??'',/no-store/);
    }
  }finally{
    if(previous===undefined)delete process.env.NET_SCOPE_MODE;
    else process.env.NET_SCOPE_MODE=previous;
  }
});
test('mail routing distinguishes Null MX from absent, failed and mixed answers',()=>{
  const check=(...rows:string[])=>mailExchangers({status:'fulfilled',value:rows.map(exchange=>({priority:0,exchange}))});
  for(const root of ['','.'])assert.deepEqual(check(root),{mx:[],mxStatus:'null'});
  assert.equal(check().mxStatus,'missing');
  assert.equal(check('mail.example.org').mxStatus,'configured');
  assert.equal(check('.','mail.example.org').mxStatus,'invalid');
  assert.equal(mailExchangers({status:'rejected',reason:{code:'ETIMEOUT'}}).mxStatus,'unavailable');
  assert.equal(mailExchangers({status:'rejected',reason:{code:'ENODATA'}}).mxStatus,'missing');
});
test('partial DNSBL coverage and budget defaults',()=>{
  const data={checked:10,items:Array(14),unavailable:4,listedCount:0,ip:'',observedAt:''};
  assert.match(dnsblSummary(data),/10\/14.*4/);
  assert.match(dnsblSummary(data,true),/Checked 10\/14.*Unavailable · 4/);
  assert.equal(initialBudget('adaptive'),2560);
  assert.equal(initialBudget('pro'),2560);
  assert.equal(initialBudget('gigabit'),2560);
  assert.equal(initialBudget('eco'),16);
});
test('community fallback never implies official availability',()=>{
  const at=Date.now(),signals={at,since:'',probes:null,reports:[{name:'Zoom',count:0,source:'down' as const}]};
  assert.equal(tileData('Zoom',undefined,signals,at).official,false);
  assert.equal(tileData('Zoom',undefined,signals,at).count,0);
  assert.equal(tileData('Zoom',undefined,signals,at+900000).count,null);
});
test('every public page has English metadata',()=>{
  for(const label of Object.values(pages).flat())assert.ok(Object.hasOwn(en,label),label);
});
