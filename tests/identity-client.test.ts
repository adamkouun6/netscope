import test from 'node:test';
import assert from 'node:assert/strict';
import {api,userMessage} from '../src/lib/client';

test('Profile errors do not expose JSON parser errors and server messages survive',async t=>{
  const profile={scope:'public',family:4,ip:'203.0.113.5',privacy:{reasons:[]},probes:{v4:null,v6:null},requestHeaders:{}};
  let body='',status=200;
  t.mock.method(globalThis,'fetch',async()=>new Response(body,{status}));
  for(body of ['', '  ', 'null','{}','{bad',JSON.stringify({...profile,family:6}),JSON.stringify({...profile,privacy:null})]){
    await assert.rejects(api('identity'),e=>userMessage(e)==='Сервер повернув некоректну відповідь.');
  }
  status=502;body='<html>error</html>';
  await assert.rejects(api('identity'),/некоректну/);
  status=429;body=JSON.stringify({error:'Try later'});
  await assert.rejects(api('identity'),/Try later/);
  status=200;
  for(const value of [profile,{...profile,ip:'::1',family:6,scope:'local'},{...profile,ip:null,family:null,scope:'unavailable'}]){
    body=JSON.stringify(value);
    assert.deepEqual(await api('identity'),value);
  }
});
