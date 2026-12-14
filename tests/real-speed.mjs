// Opt-in external benchmark. Never included in npm test.
import https from 'node:https';
import {randomBytes} from 'node:crypto';
import {endpoints} from '../src/lib/nodes.ts';

if (!process.argv.includes('--live')) throw Error('Use --live to send test traffic (~1 GiB)');
const MiB=2**20, payload=randomBytes(4*MiB);
async function measure(id, streams, up) {
  const server=endpoints(id);
  const agent=new https.Agent({keepAlive:true,maxSockets:streams,family:4});
  const times=[], hosts=new Set();
  function request(probe=false) {
    const url=probe?server.echo:up?server.up:server.down+'&n='+Math.random();
    const method=probe&&id==='kyiv'?'HEAD':!probe&&up?'POST':'GET';
    return new Promise((resolve,reject)=>{
      const start=performance.now();
      const req=https.request(url,{agent,method,signal:AbortSignal.timeout(12000),
        headers:{'Cache-Control':'no-cache',...(method==='POST'?{'Content-Length':payload.length}:{})}},res=>{
        hosts.add(res.socket.remoteAddress+(res.headers['cf-meta-colo']||''));
        if(res.statusCode!==200||(!probe&&up&&id==='cloud'&&+res.headers['cf-meta-upload-bytes']!==payload.length)){
          reject(Error(id+' unexpected response '+res.statusCode));res.destroy();return;
        }
        if(probe)times.push(performance.now()-start);
        let bytes=0;
        res.on('error',reject);
        res.on('data',part=>{
          bytes+=part.length;
          if(!probe&&!up&&id==='kyiv'&&bytes>=quota){
            resolve(bytes);res.destroy();
          }
        });
        res.on('end',()=>resolve(up?payload.length:bytes));
      });
      req.on('error',reject);
      req.end(method==='POST'?payload:undefined);
    });
  }
  const quota=(up?24:48)*MiB/streams;
  try {
    for(let i=0;i<2;i++)await Promise.all(Array.from({length:streams},()=>request(true)));
    const start=performance.now();
    const runs=await Promise.all(Array.from({length:streams},async()=>{
      let bytes=0;
      while(bytes<quota){
        const n=await request();
        if(n<(!up&&id==='kyiv'?quota:payload.length))throw Error('short transfer');
        bytes+=n;
      }
      return {bytes,ms:performance.now()-start};
    }));
    const ms=Math.max(...runs.map(r=>r.ms)), bytes=runs.reduce((a,r)=>a+r.bytes,0);
    console.log([id,streams,up?'up':'down',(bytes*.008/ms).toFixed(2),bytes,Math.round(ms),
      Math.round(Math.min(...runs.map(r=>r.ms))),Math.round(Math.min(...times)),[...hosts].join('|')].join(','));
  }finally{agent.destroy()}
}
console.log('node,streams,direction,Mbps,bytes,ms,firstFinishedMs,minHttpMs,server');
for(const n of [1,3,6,6,3,1]){
  for(const id of ['kyiv','cloud']){
    for(const up of [false,true]){
      try{await measure(id,n,up)}catch(e){console.error(id,n,up,e.message)}
    }
  }
}
