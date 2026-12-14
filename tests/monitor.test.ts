import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stats} from '../src/lib/stability';
import {bins,day} from '../src/lib/outage-data';
import {endpoints,ids} from '../src/lib/nodes';

test('failed requests are not zero latency and suspended time breaks runs',()=>{
  const result=stats([10,null,null,null,30].map((ms,i)=>({ms,at:[0,5000,10000,30000,35000][i]})));
  assert.equal(result.median,20);
  assert.equal(result.p95,30);
  assert.deepEqual(result.runs.map(r=>r.count),[2,1]);
  assert.equal(stats([]).median,null);
  assert.equal(stats([{at:1,ms:null}]).p95,null);
});

test('incident counts use UTC calendar days and exclude future events',()=>{
  const at=8*day;
  const events=[day,2*day,at-1,at,at+1].map(at=>({at,title:'',url:'',state:''}));
  assert.deepEqual(bins(events,at),[1,0,0,0,0,1,1]);
});

test('external measurements keep all stages on the chosen HTTPS origin',()=>{
  for(const id of ids){
    const server=endpoints(id);
    if(!server){assert.equal(id,'local'); continue;}
    const urls=[server.echo,server.down,server.up].map(url=>new URL(url));
    assert.ok(urls.every(u=>u.protocol==='https:' && u.origin===urls[0].origin));
  }
});
