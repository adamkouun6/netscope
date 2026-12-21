import test from 'node:test';
import assert from 'node:assert/strict';
import {beginMeasurement,measuring,whenIdle} from '../src/lib/measuring';

test('statistics wait until every measurement has finished',async()=>{
  await whenIdle();
  const speed=beginMeasurement(),monitor=beginMeasurement();
  let sent=false;
  const pending=whenIdle().then(()=>{sent=true});
  speed();speed();
  await new Promise(r=>setTimeout(r,5));
  assert.equal(sent,false);
  assert.equal(measuring(),true);
  monitor();
  await pending;
  assert.equal(sent,true);
  assert.equal(measuring(),false);
});
