import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {monitorEventLoopDelay} from 'node:perf_hooks';

export function policy(env,html){
  const hashes=new Set();
  for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    if(!match[2]||/\bsrc=/.test(match[1]))continue;
    hashes.add("'sha256-"+createHash('sha256').update(match[2].replaceAll('\r\n','\n')).digest('base64')+"'");
  }
  // Automatic RUM uses both the plain URL and a version suffix under /beacon.min.js/.
  if(env.PUBLIC_ORIGIN==='https://netscope.org.uk'&&env.NET_SCOPE_MODE==='public'){
    hashes.add('https://static.cloudflareinsights.com/beacon.min.js');
    hashes.add('https://static.cloudflareinsights.com/beacon.min.js/');
  }
  const allowed=new Set(['https://speed.org.ua','https://speedtest.hosting.in.ua','https://speed.cloudflare.com',
    ...['fra','ams','lon'].map(city=>'https://'+city+'.speedtest.clouvider.net')]);
  for(const [key,value] of Object.entries(env)){
    if(!/^(NEXT_PUBLIC_(NODE|SPEED)_[A-Z]+|IPV[46]_PROBE_URL)$/.test(key))continue;
    try{const url=new URL(value);if(url.protocol==='https:')allowed.add(url.origin)}catch{}
  }
  if(/^[a-z0-9.-]+\.[a-z]+$/i.test(env.DNS_PROBE_ZONE||''))allowed.add('https://*.'+env.DNS_PROBE_ZONE);
  return ["default-src 'self'","base-uri 'none'","frame-ancestors 'none'","object-src 'none'","form-action 'self'",
    "script-src 'self' "+[...hashes].join(' '),"style-src 'self' 'unsafe-inline'","img-src 'self' data:",
    "frame-src https://www.openstreetmap.org","connect-src 'self' "+[...allowed].join(' ')].join('; ');
}
export function staticPolicy(){
  const base='.next/server/app/';
  const read=name=>readFileSync(base+name,'utf8');
  const fallback=policy(process.env,read('_not-found.html')+'\n'+read('_global-error.html'));
  const policies=new Map();
  for(const file of readdirSync(base,{recursive:true})){
    const name=file.replaceAll('\\','/');
    if(!name.endsWith('.html')||name.startsWith('_'))continue;
    policies.set(name==='index.html'?'/':'/'+name.slice(0,-5),policy(process.env,read(file)));
  }
  return url=>policies.get(url.split('?')[0].replace(/\/$/,'')||'/')??fallback;
}
export function telemetry(){
  const delay=monitorEventLoopDelay({resolution:20});
  delay.enable();
  let total=0,errors=0,active=0,index=0,cpu=process.cpuUsage(),last=performance.now(),percent=0;
  const durations=[];
  setInterval(()=>{
    const now=performance.now(),used=process.cpuUsage(cpu);
    percent=(used.user+used.system)/(now-last)/10;
    last=now;cpu=process.cpuUsage();
  },2000).unref();
  return {
    observe(res){
      const start=performance.now();
      active++;total++;
      res.once('close',()=>{
        active--;
        if(!res.writableFinished||res.statusCode>=500)errors++;
        durations[index++%1024]=performance.now()-start;
      });
    },
    snapshot(){
      const sorted=durations.slice().sort((a,b)=>a-b);
      const p=q=>Math.round(sorted[Math.ceil(sorted.length*q)-1]??0);
      return {active,total,errors,cpu:Math.round(percent),rss:Math.round(process.memoryUsage().rss/1048576),
        p50:p(.5),p95:p(.95),p99:p(.99),lag:Math.round(delay.percentile(95)/1e6)};
    }
  };
}
