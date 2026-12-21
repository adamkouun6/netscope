import { createServer } from 'node:http';
import {capabilities} from './services/capabilities.mjs';
import { isIP } from 'node:net';
import next from 'next';
import {info} from './services/info.mjs';
import {asnPages} from './services/asn-pages.mjs';
import {blocklistPages} from './services/blocklists-page.mjs';
import {exporter} from './services/metrics.mjs';
import {staticPolicy,telemetry} from './services/runtime.mjs';
import {fork} from 'node:child_process';
import ipaddr from 'ipaddr.js';

const edgeRanges = new Set(['private', 'loopback', 'uniqueLocal']);
function privatePeer(address) {
  if (!address || !ipaddr.isValid(address)) return false;
  return edgeRanges.has(ipaddr.process(address).range());
}

const dev = process.argv.includes('--dev');
process.env.NETSCOPE_GEO_WORKER=(!dev&&!process.env.CI&&process.env.GEO_MONITOR!=='0')?'1':'0';
const port = Number(process.env.PORT || 3000);
const hostname = process.env.BIND_HOST || '127.0.0.1';
const features=capabilities(process.env,hostname);
process.env.NETSCOPE_LAB_ENABLED=features.lab?'1':'0';
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

const security=dev?null:staticPolicy();
const metrics=telemetry();
const monitor=process.env.METRICS_HOST?exporter(metrics,process.env.METRICS_HOST):null;
let draining=false;
const analytics=!dev && process.env.ANALYTICS_UPDATE!=='0' && process.env.NET_SCOPE_MODE!=='public'?
  fork('./services/analytics/worker.mjs',[],{windowsHide:true}):null;


const lab = features.lab
  ? await (await import('./services/speed-node/lab.mjs')).createLab(Number(port)) : null;
const server = createServer({ requestTimeout: 70_000, headersTimeout: 66_000 }, (request, response) => {
  const reply=(code,obj)=>{
    response.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
    response.end(JSON.stringify(obj));
  };
  if(request.url==='/healthz')return reply(200,{alive:true});
  if(request.url==='/readyz')return reply(draining?503:200,{ready:!draining});
  if(draining)return reply(503,{ready:false});
  if(request.url==='/api/system-status')return features.admin?reply(200,metrics.snapshot()):reply(404,{});
  metrics.observe(response);
  // Redirect legacy ?lang=en query links to /en/... in a single hop, keeping other params.
  if ((request.method === 'GET' || request.method === 'HEAD') && request.url?.includes('lang=en')) {
    const parsed = new URL(request.url, 'http://localhost');
    if (parsed.searchParams.get('lang') === 'en' && !parsed.pathname.startsWith('/en') && !parsed.pathname.startsWith('/api/') && !parsed.pathname.startsWith('/_next/')) {
      parsed.searchParams.delete('lang');
      const target = '/en' + (parsed.pathname === '/' ? '' : parsed.pathname) + (parsed.searchParams.toString() ? '?' + parsed.searchParams.toString() : '');
      response.writeHead(301, { Location: target, 'Cache-Control': 'public, max-age=3600' });
      response.end();
      return;
    }
  }
  const pathname = request.url?.split('?')[0];
  // Start the private profile fetch in parallel with hydration. Never cache it.
  if(request.method==='GET' && (pathname==='/' || pathname==='/en') &&
     request.headers.accept?.includes('text/html') && !request.headers.rsc){
    response.setHeader('Link','</api/identity>; rel=preload; as=fetch; crossorigin=anonymous; fetchpriority=high');
  }
  // Start the cached reports before hydration, only for a document navigation.
  if(request.method==='GET' && (pathname==='/outages' || pathname==='/en/outages') &&
     request.headers.accept?.includes('text/html') && !request.headers.rsc){
    response.setHeader('Link',[
      '</api/service-map>; rel=preload; as=fetch; crossorigin=anonymous',
      '</api/outages>; rel=preload; as=fetch; crossorigin=anonymous; fetchpriority=low'
    ].join(', '));
  }
  if(security && !request.url?.startsWith('/api/') && !request.url?.startsWith('/_next/')){
    response.setHeader('Cross-Origin-Opener-Policy','same-origin');
    // Diagnostic only. Do not block external entry scripts or dynamic chunks.
    if(process.env.CSP_REPORT_ONLY==='1')response.setHeader('Content-Security-Policy-Report-Only',
      "require-trusted-types-for 'script'"+(process.env.CSP_STRICT_TRIAL==='1'
        ? "; "+security(request.url).split('; ').find(rule=>rule.startsWith('script-src'))+" 'strict-dynamic'" : ''));
  }
  if(security)response.setHeader('Content-Security-Policy',security(request.url));
  if((request.method==='GET'||request.method==='HEAD')&&(info(request,response)||asnPages(request,response)||blocklistPages(request,response)))return;
  if(request.url?.startsWith('/api/') && !/^\/api\/[a-z0-9-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(request.url.split('?')[0]))return reply(404,{});
  if(request.method==='POST'&&request.url?.startsWith('/api/')){
    const {origin,host}=request.headers;
    const local=features.lab||hostname==='127.0.0.1';
    const expected=local?'http://'+host:(process.env.PUBLIC_ORIGIN||'https://'+host);
    if(request.headers['sec-fetch-site']==='cross-site'||(origin&&origin!==expected)||
       (!origin&&request.headers['sec-fetch-site']!=='same-origin'))return reply(403,{error:'Origin required'});
  }
  if(request.url==='/api/features'){
    response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    response.end(JSON.stringify(features));return;
  }
  if (request.url?.startsWith('/api/local-lab')) {
    if (!lab) {response.writeHead(404);response.end();return}
    void lab.handle(request,response,features.admin).catch(()=>{response.writeHead(500);response.end()});
    return;
  }
  if(!features.lab&&['/api/download','/api/upload','/api/speed-session'].includes(request.url?.split('?')[0])){
    response.writeHead(404,{'Content-Type':'application/json','Cache-Control':'no-store'});
    response.end(JSON.stringify({error:'Local measurements disabled'}));return;
  }
  request.headers['x-netscope-lab']=features.lab?'1':'0';
  const edgeIp = request.headers['x-netdiag-edge-ip'];
  const peer = request.socket.remoteAddress;
  // Trust the edge header only from a private peer (the gateway), never from a public client.
  const trustEdge = process.env.TRUST_PRIVATE_EDGE === '1' && privatePeer(peer);
  delete request.headers['x-netdiag-edge-ip'];
  delete request.headers['x-netdiag-client-ip'];
  const clientIp = trustEdge && typeof edgeIp === 'string' && isIP(edgeIp) ? edgeIp : peer;
  if (clientIp) request.headers['x-netdiag-client-ip'] = clientIp;
  void handle(request, response).catch((error) => {
    console.error('Request failed', error.name);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
});

// Warm public, non-personalized reports sequentially to avoid event-loop
// spikes on the main Next.js HTTP thread. A warm hit performs no external requests.
let warmTimer;
let warming=false;
async function warmReports(){
  if(warming||draining)return;
  warming=true;
  const routes=['service-map','outages','service-signals','incident-map?layer=ukraine','incident-map?layer=world'];
  try{
    for(const tool of routes){
      if(draining)break;
      try{
        const response=await fetch('http://127.0.0.1:'+port+'/api/'+tool,{
          signal:AbortSignal.timeout(22000),redirect:'error'
        });
        await response.body?.cancel();
        if(!response.ok)console.warn('Report warmup',tool,response.status);
      }catch(error){console.warn('Report warmup',tool,error.name);}
      await new Promise(resolve=>setTimeout(resolve,450).unref());
    }
  }finally{warming=false;}
}
server.keepAliveTimeout = 65_000;
server.listen(port, hostname, () => {
  console.log(`NetScope listening on http://${hostname}:${port}`);
  if(!dev && hostname==='0.0.0.0' && features.mode==='public' && process.env.WARM_REPORTS!=='0'){
    void warmReports();
    warmTimer=setInterval(warmReports,60_000).unref();
  }
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {draining=true;
    clearInterval(warmTimer);
    monitor?.close();
    analytics?.kill();
    setTimeout(()=>{server.closeAllConnections();process.exit(1)},15000).unref();
    server.close(()=>{lab?.close();process.exit(0)});
    server.closeIdleConnections()});
}

