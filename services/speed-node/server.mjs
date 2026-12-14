import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const MiB = 1024 ** 2;
const payload = randomBytes(8 * MiB);

/** @param {ReturnType<typeof import('./shaper.mjs').shaper> | undefined} [simulate] */
export function speedNode(city, origin, dailyMiB = 4096, simulate = undefined) {
  if (!['kyiv','dnipro','lviv','odesa'].includes(city)) throw Error('Invalid CITY');
  const site = new URL(origin);
  if (site.origin !== origin || !(site.protocol === 'https:' ||
      (site.protocol === 'http:' && ['localhost','127.0.0.1'].includes(site.hostname)))) throw Error('Invalid SITE_ORIGIN');
  if (!Number.isSafeInteger(dailyMiB) || dailyMiB < 1) throw Error('Invalid DAILY_MIB');
  // Simulated loopback transfers never leave the machine or consume provider bandwidth.
  const labMiB=simulate?65536:0;
  let day = -1, labUsed=0, reserved = 0, active = 0, window = -1, requests = 0;
  let completed=0, sent=0, received=0;
  const server = createServer({requestTimeout:30000,headersTimeout:10000}, async (req,res)=>{
    const now = Date.now();
    const finish = status => {res.writeHead(status);res.end()};
    res.setHeader('Cache-Control','no-store, no-transform');
    res.setHeader('X-NetScope-City', city);
    if (req.url === '/health' && req.method === 'GET') {
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({city,version:1}));
    }
    if (req.headers.origin !== origin && !(simulate && req.headers.origin===origin.replace('127.0.0.1','localhost'))) return finish(403);
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Expose-Headers','X-NetScope-City');
    res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
    res.setHeader('Access-Control-Max-Age','600');
    if (window !== Math.floor(now/1000)) {window=Math.floor(now/1000);requests=0}
    if (++requests > 150) return finish(429);
    if (req.method === 'OPTIONS') return finish(204);
    const sim=simulate&&req.url.includes('?run=')?simulate(req,res):null;
    const path=sim?.path??req.url;
    if(sim){
      if(path==='/metrics'&&req.method==='GET'){
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify(sim.stats()));
      }
      await sim.delay();
      if(res.destroyed)return;
    }
    if (day !== Math.floor(now/86400000)) {day=Math.floor(now/86400000);reserved=0;labUsed=0}
    const available=sim?labMiB*MiB-labUsed:dailyMiB*MiB-reserved;
    if (req.method === 'GET' && path === '/ping') return finish(available<=0 ? 429 : 204);
    const down = req.method === 'GET' && /^\/download\?bytes=(\d+)$/.exec(path);
    const up = req.method === 'POST' && path === '/upload';
    if (!down && !up) return finish(404);
    const n = Number(down ? down[1] : req.headers['content-length']);
    if (!Number.isInteger(n) || n < 1 || n > payload.length) return finish(413);
    if (n>available || active >= 12) return finish(429);
    if(sim)labUsed+=n;else reserved+=n;
    active++;
    res.once('close',()=>{active--});
    if (down) {
      res.once("finish",()=>{sent+=n;completed++});
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':n});
      if(sim)return sim.send(payload.subarray(0,n)).catch(()=>res.destroy());
      return res.end(payload.subarray(0,n));
    }
    let bytes=0;
    try {
      if(sim)bytes=await sim.receive(req);
      else for await (const part of req) bytes+=part.length;
      if (bytes!==n) return finish(400);
      res.setHeader('Content-Type','application/json');
      received+=bytes;completed++;
      res.end(JSON.stringify({bytes}));
    } catch {res.destroy()}
  });
  server.stats=()=>({active,completed,sent,received,labMiB,labUsed:day===Math.floor(Date.now()/86400000)?labUsed:0,reserved:day===Math.floor(Date.now()/86400000)?reserved:0,dailyMiB});
  server.maxConnections=64;
  server.setTimeout(30000);
  return server;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {CITY,SITE_ORIGIN,DAILY_MIB='4096',BIND='127.0.0.1',PORT='8080'}=process.env;
  speedNode(CITY,SITE_ORIGIN,Number(DAILY_MIB)).listen(Number(PORT),BIND,()=>console.log('NetScope',CITY,PORT));
}
