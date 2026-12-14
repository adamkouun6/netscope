import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {speedNode} from '../services/speed-node/server.mjs';

for(const city of ['kyiv','dnipro','lviv','odesa']){
 test('loopback speed node '+city,async t=>{
   const origin='https://app.example.org';
   const server=speedNode(city,origin,1);
   server.listen(0,'127.0.0.1');
   await once(server,'listening');
   t.after(()=>{server.close();server.closeAllConnections()});
   const addr=server.address();
   assert.ok(addr && typeof addr!=='string');
   const base='http://127.0.0.1:'+addr.port;
   const headers={origin};
   const get=(path:string)=>fetch(base+path,{headers});
   assert.equal((await fetch(base+'/ping')).status,403);
   const ping=await get('/ping');
   assert.equal(ping.status,204);
   assert.equal(ping.headers.get('x-netscope-city'),city);
   assert.equal(ping.headers.get('access-control-allow-origin'),origin);
   assert.equal((await fetch(base+'/upload',{headers,method:'OPTIONS'})).status,204);
   assert.equal((await get('/download?bytes=8388609')).status,413);
   const dl=await get('/download?bytes=524288');
   assert.equal((await dl.arrayBuffer()).byteLength,524288);
   const upload=await fetch(base+'/upload',{headers,method:'POST',body:new Uint8Array(524288)});
   assert.deepEqual(await upload.json(),{bytes:524288});
   assert.equal((await get('/download?bytes=1')).status,429);
   assert.equal((await get('/ping')).status,429);
 });
}
