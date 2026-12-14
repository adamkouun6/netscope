import {fork} from 'node:child_process';
import {request as transfer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {rename,mkdir,writeFile,readdir,readFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

export async function createLab(port,dir='data/local-lab',spawnWorker=fork){
  const host='127.0.0.1:'+port, origin='http://'+host;
  const nodes=['kyiv','dnipro','lviv','odesa'].map(city=>({city,child:null,state:'offline'}));
  const inbox=new Map();
  await mkdir(dir,{recursive:true});
  const path=id=>join(dir,id+'.json');
  for (const file of await readdir(dir)){
    if(!/^[0-9a-f-]{36}\.json$/.test(file))continue;
    const entry=JSON.parse(await readFile(join(dir,file),'utf8'));
    if(entry.id+'.json'===file)inbox.set(entry.id,entry);
  }
  let closed=false,checking=false;
  const log=join(dir,'uptime.log');
  const buckets=JSON.parse(await readFile(log,'utf8').catch(e=>{if(e.code==='ENOENT')return '{}';throw e}));
  const hour=3600000;
  function availability(city){
    return [1,7,30].map(days=>{
      let ok=0,count=0;
      for(const [key,samples] of Object.entries(buckets)){
        if(+key<Date.now()-days*24*hour||!samples[city])continue;
        ok+=samples[city][0];count+=samples[city][1];
      }
      return {days,ok,count};
    });
  }
  async function probe(){
    if(closed||checking)return;
    checking=true;
    try{
      const now=Date.now(),key=Math.floor(now/hour)*hour;
      for(const ts of Object.keys(buckets))if(+ts<now-720*hour)delete buckets[ts];
      const bucket=buckets[key]??={};
      await Promise.all(nodes.map(async n=>{
        let ok=false;
        const s=n.stats;
        if(s&&performance.now()-n.last<4000){
          try{
            const t=performance.now();
            const r=await fetch('http://127.0.0.1:'+s.port+'/ping',{headers:{origin},redirect:'error',signal:AbortSignal.timeout(1500)});
            ok=r.status===204&&r.headers.get('x-netscope-city')===n.city&&s.port===n.stats?.port;
            if(ok)n.ping=+(performance.now()-t).toFixed(2);
          }catch{}
        }
        if(!ok)n.ping=null;
        const v=bucket[n.city]??=[0,0];
        v[0]+=Number(ok);v[1]++;
      }));
      if(!closed){
        await writeFile(log+'.tmp',JSON.stringify(buckets));
        await rename(log+'.tmp',log);
      }
    }finally{checking=false}
  }
  function sample(){void probe().catch(()=>console.warn('Lab availability log unavailable'))}
  function start(n){
    clearTimeout(n.retry);
    if(closed)return;
    if(n.child)return;
    Object.assign(n,{state:'starting',ping:null,stats:null,history:[],result:null,last:0});
    const child=spawnWorker(new URL('./worker.mjs',import.meta.url),[n.city,origin],{execArgv:[],env:{SystemRoot:process.env.SystemRoot}});
    n.child=child;
    child.on('message',s=>{
      const now=performance.now();
      const rate=n.stats?8*(s.sent+s.received-n.stats.sent-n.stats.received)/Math.max(1,now-n.last)/1000:0;
      n.history.push(+rate.toFixed(2));
      if(n.history.length>60)n.history.shift();
      Object.assign(n,{stats:s,last:now,state:'online'});
    });
    const end=()=>{
      if(n.child!==child)return;
      Object.assign(n,{child:null,ping:null,stats:null,state:n.stopping?'offline':'failed'});
      if(!closed&&!n.stopping){
        n.restarts=(n.restarts??0)+1;
        n.retry=setTimeout(()=>start(n),Math.min(30000,1000*2**Math.min(5,n.restarts-1)));
      }
    };
    child.once('exit',end);
    child.once('error',end);
  }
  async function stop(n){
    clearTimeout(n.retry);
    if(!n.child){n.state='offline';return}
    n.stopping=true;
    const done=once(n.child,'exit');
    n.child.kill();
    await done;
    n.stopping=false;
  }
  async function check(n){
    const base='http://127.0.0.1:'+n.stats.port;
    const headers={origin},signal=AbortSignal.timeout(12000);
    const request=async(url,opts={})=>{
      const r=await fetch(base+url,{headers,redirect:'error',signal,...opts});
      if(!r.ok||r.headers.get('x-netscope-city')!==n.city)throw Error('Node mismatch');
      return r;
    };
    n.result=null;
    const t=performance.now();
    await request('/ping');
    const ms=+(performance.now()-t).toFixed(2);
    const size=1048576;
    for(let i=0;i<8;i++){
      const data=await (await request('/download?bytes='+size)).arrayBuffer();
      if(data.byteLength!==size)throw Error('Incomplete download');
      const ack=await (await request('/upload',{method:'POST',body:data})).json();
      if(ack.bytes!==size)throw Error('Incomplete upload');
      if(i<7)await delay(400);
    }
    n.result={ms,at:Date.now()};
  }
  nodes.forEach(start);
  const initial=setTimeout(sample,1200),monitor=setInterval(sample,10000);
  const close=()=>{closed=true;clearTimeout(initial);clearInterval(monitor);nodes.forEach(n=>{clearTimeout(n.retry);n.child?.kill()})};
  async function handle(req,res,admin=true){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json');
    const send=(status,data={})=>{res.writeHead(status);res.end(JSON.stringify(data))};
    if(req.socket.remoteAddress!=='127.0.0.1'||![host,'localhost:'+port].includes(req.headers.host)||
        req.headers.forwarded||req.headers['x-forwarded-for']||req.headers['x-netdiag-edge-ip'])return send(403);
    const route=/^\/api\/local-lab\/(kyiv|dnipro|lviv|odesa)\/(ping|download|upload|metrics)(\?run=[a-f0-9-]{36}&rate=\d+&delay=\d+&jitter=\d+(?:&up=\d+&pattern=(?:flat|dip|pause|busy|queue))?(?:&bytes=\d+)?)$/.exec(req.url);
    if(route){
      const node=nodes.find(n=>n.city===route[1]);
      const upload=route[2]==='upload';
      if(req.headers['sec-fetch-site']!=='same-origin'||req.method!==(upload?'POST':'GET'))return send(403);
      if(!node?.stats||node.state!=='online')return send(503);
      const size=Number(req.headers['content-length']);
      if(upload&&(!Number.isInteger(size)||size<1||size>8388608))return send(413);
      const upstream=transfer({hostname:'127.0.0.1',port:node.stats.port,method:req.method,
        path:'/'+route[2]+route[3],headers:upload?{origin,'content-length':size}:{origin},timeout:25000},reply=>{
          res.writeHead(reply.statusCode,reply.headers);
          reply.on('error',()=>res.destroy());
          reply.pipe(res);
        });
      upstream.on('timeout',()=>upstream.destroy());
      upstream.on('error',()=>{if(!res.headersSent&&!res.destroyed)send(502);else res.destroy()});
      res.once('close',()=>{if(!res.writableFinished)upstream.destroy()});
      req.pipe(upstream);
      return;
    }
    if(req.url!=='/api/local-lab'||req.headers['x-lab']!=='1')return send(403);
    if(req.method==='GET')return send(200,{
      nodes:nodes.map(({city,state,stats,result,history,busy,last,ping,restarts})=>({
        ping,restarts:restarts??0,uptime:availability(city),
        city,state:state==='online'&&performance.now()-last>4000?'stale':state,stats,result,history,busy
      })),applications:admin?[...inbox.values()].sort((a,b)=>b.at-a.at):[]
    });
    if(!admin)return send(403);
    if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||
      req.headers['content-type']!=='application/json')return send(403);
    let body='';
    req.setEncoding('utf8');
    for await(const chunk of req){body+=chunk;if(body.length>4096)return send(413)}
    let item;
    try{item=JSON.parse(body)}catch{return send(400)}
    if(!item||typeof item!=='object')return send(400);
    const {action,city,id}=item;
    const n=nodes.find(row=>row.city===city);
    if(action==='remove'){
      if(!inbox.has(id))return send(404);
      await unlink(path(id));inbox.delete(id);
      return send(200);
    }
    if(action==='apply'){
      const {company,email,mbps,consent}=item;
      if(!n||typeof company!=='string'||company.trim().length<2||company.length>100||
        typeof email!=='string'||email.length>160||!/^\S+@[^@\s]+\.[^@\s]+$/.test(email)||
        !Number.isInteger(mbps)||mbps<1000||mbps>100000||consent!==true)return send(400);
      if(inbox.size>=100)return send(429);
      const data={company:company.trim(),city,email,mbps,at:Date.now(),id:randomUUID()};
      await writeFile(path(data.id),JSON.stringify(data),{flag:'wx',mode:0o600});
      inbox.set(data.id,data);
      return send(201,{id:data.id});
    }
    if(!n||!['start','stop','restart','test'].includes(action))return send(400);
    if(n.busy||action==='test'&&n.state!=='online')return send(409);
    n.busy=action;
    try{
      if(action==='test')await check(n);
      if(action==='stop'||action==='restart')await stop(n);
      if(action==='start'||action==='restart')start(n);
      return send(200);
    }catch{return send(503)}
    finally{n.busy=null}
  }
  return {handle,close};
}
