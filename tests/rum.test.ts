import {test} from 'node:test';
import assert from 'node:assert/strict';
import {policy} from '../services/runtime.mjs';
test('RUM only permits the beacon script on public NetScope and uses same-origin reporting',()=>{
 const env={PUBLIC_ORIGIN:'https://netscope.org.uk',NET_SCOPE_MODE:'public'};
 const csp=policy(env,'<script>example()</script>');
 const script=csp.split('; ').find((s:string)=>s.startsWith('script-src'))!;
 assert.match(script,/'sha256-/);
 assert.deepEqual(script.split(' ').filter((s:string)=>s.startsWith('https:')),['https://static.cloudflareinsights.com/beacon.min.js','https://static.cloudflareinsights.com/beacon.min.js/']);
 assert.doesNotMatch(script,/unsafe-|\*/);
 assert.match(csp,/connect-src 'self'/);
 assert.doesNotMatch(policy({...env,NET_SCOPE_MODE:'admin'},''),/cloudflareinsights/);
 assert.doesNotMatch(policy({...env,PUBLIC_ORIGIN:'http:\/\/localhost'},''),/cloudflareinsights/);
});
