import {test} from 'node:test';
import assert from 'node:assert/strict';
import {policy} from '../services/runtime.mjs';
test('CSP allows only hashed inline scripts and no third-party analytics',()=>{
 const env={PUBLIC_ORIGIN:'https://netscope.org.uk',NET_SCOPE_MODE:'public'};
 for(const e of [env,{...env,NET_SCOPE_MODE:'admin'},{...env,PUBLIC_ORIGIN:'http://localhost'}]){
  const csp=policy(e,'<script>example()</script>');
  const script=csp.split('; ').find((s:string)=>s.startsWith('script-src'))!;
  assert.match(script,/'sha256-/);
  assert.deepEqual(script.split(' ').filter((s:string)=>s.startsWith('https:')),[]);
  assert.doesNotMatch(script,/unsafe-|\*/);
  assert.match(csp,/connect-src 'self'/);
  assert.doesNotMatch(csp,/cloudflareinsights/);
 }
});
