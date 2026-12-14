import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLab} from '../services/speed-node/lab.mjs';
import {createServer} from 'node:http';
import {fork,type ChildProcess,type ForkOptions} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rmdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';

test('four local processes, traffic, lifecycle and local inbox',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'netscope-test-'));
 const server=createServer();
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const addr=server.address();
 assert.ok(addr&&typeof addr==='object');
 const origin='http://127.0.0.1:'+addr.port;
 const workers:ChildProcess[]=[];
 const lab=await createLab(addr.port,dir,(file:URL|string,args?:readonly string[]|ForkOptions,options?:ForkOptions)=>{
   const worker=Array.isArray(args)?fork(file,args,options):fork(file,args as ForkOptions);
   workers.push(worker);
   return worker;
 });
 server.on('request',lab.handle);
 t.after(async()=>{lab.close();server.close();server.closeAllConnections();await unlink(join(dir,'uptime.log')).catch(()=>{});await rmdir(dir)});
 const request=(body?:object)=>fetch(origin+'/api/local-lab',{headers:{origin,'content-type':'application/json','x-lab':'1'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 const state=async()=>await (await request()).json();
 async function ready(){
   for(let i=0;i<80;i++){
     const {nodes}=await state();
     if(nodes.every((n:{state:string})=>n.state==='online'))return nodes;
     await delay(100);
   }
   throw Error('lab did not start');
 }
 const nodes=await ready();
 assert.equal(new Set(nodes.map((n:{stats:{port:number}})=>n.stats.port)).size,4);
 assert.equal((await request({city:'kyiv',action:'stop'})).status,200);
 assert.equal((await state()).nodes[0].state,'offline');
 assert.equal((await request({city:'kyiv',action:'start'})).status,200);
 assert.equal((await request({city:'odesa',action:'restart'})).status,200);
 await ready();
 const results=await Promise.all(['kyiv','dnipro','lviv','odesa'].map(city=>request({city,action:'test'})));
 assert.ok(results.every(r=>r.ok));
 await delay(1200);
 for(const row of (await state()).nodes){
   assert.equal(row.stats.sent,8388608);
   assert.equal(row.stats.received,8388608);
   assert.ok(row.result.ms>=0&&Math.max(...row.history)>0);
 }
 const form={action:'apply',company:'Test',email:'lab@example.org',city:'odesa',mbps:1000};
 assert.equal((await request(form)).status,400);
 const {id}=await (await request({...form,consent:true})).json();
 assert.equal((await state()).applications[0].id,id);
 assert.equal((await request({action:'remove',id})).status,200);
 assert.equal((await state()).applications.length,0);
 workers[1].kill();
 await once(workers[1],'exit');
 const restarted=await ready();
 assert.equal(restarted[1].restarts,1);
 assert.equal(restarted[0].restarts,0);
 assert.ok(restarted[0].uptime[0].count>0);
 const suffix='?run='+crypto.randomUUID()+'&rate=10&delay=30&jitter=0';
 const sim=(route:string,options={})=>fetch(origin+'/api/local-lab/lviv/'+route+suffix+(route==='download'?'&bytes=262144':''),{headers:{'sec-fetch-site':'same-origin'},...options});
 const start=performance.now();
 assert.equal((await sim('ping')).status,204);
 assert.ok(performance.now()-start>=25);
 const downloads=await Promise.all([sim('download'),sim('download')]);
 await Promise.all(downloads.map(r=>r.arrayBuffer()));
 const upload=await sim('upload',{method:'POST',body:new Uint8Array(131072)});
 assert.equal((await upload.json()).bytes,131072);
 const counters=await (await sim('metrics')).json();
 assert.equal(counters.down.bytes,524288);
 assert.equal(counters.up.bytes,131072);
 assert.ok(counters.down.ms>=400);
});
