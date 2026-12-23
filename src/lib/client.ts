import { median, type DnsblResult, type SpeedResult } from './contracts';

export function dnsblSummary(result: DnsblResult,en=false) {
  const {checked,unavailable,listedCount,items}=result;
  const coverage=(en?'Checked':'Перевірено')+' '+checked+'/'+items.length;
  const hits=checked?(en?'Listed in ':'Збігів у базах · ')+listedCount:(en?'No responses':'Немає відповідей');
  return [hits,coverage,unavailable?(en?'Unavailable · ':'Недоступно · ')+unavailable:''].filter(Boolean).join(' · ');
}

import ipaddr from 'ipaddr.js';

function validProfile(p: any): boolean {
  if (!p || !['public','local','unavailable'].includes(p.scope)) return false;
  if (p.ip == null ? p.scope==='public'||p.family!=null :
    typeof p.ip!=='string'||!ipaddr.isValid(p.ip)||p.family!==(ipaddr.IPv4.isValid(p.ip)?4:6)) return false;
  const record=(v:unknown)=>!!v&&typeof v==='object'&&!Array.isArray(v);
  return record(p.probes) && ['v4','v6'].every(key=>p.probes[key]===null||/^https:\/\//.test(p.probes[key])) &&
    record(p.requestHeaders)&&Object.values(p.requestHeaders).every(v=>typeof v==='string') &&
    Array.isArray(p.privacy?.reasons)&&p.privacy.reasons.every((v:unknown)=>typeof v==='string') &&
    ['city','region','country','countryCode','organization','isp','timezone','ptr','networkType','geoSource','postal','node','currency','callingCode','utcOffset'].every(k=>p[k]==null||typeof p[k]==='string') &&
    ['asn','lat','lon'].every(k=>p[k]==null||Number.isFinite(p[k]));
}

function localizedApiError(status: number, raw?: unknown): string {
  const message = typeof raw === 'string' ? raw.trim() : '';
  const known: Record<string, string> = {
    'Unavailable': 'Сервіс тимчасово недоступний. Спробуйте ще раз за хвилину.',
    'Service Unavailable': 'Сервіс тимчасово недоступний. Спробуйте ще раз за хвилину.',
    'Origin required': 'Запит відхилено перевіркою джерела.',
    'Local measurements disabled': 'Локальні вимірювання вимкнено на цьому сервері.',
    'Too many requests': 'Забагато запитів. Спробуйте трохи пізніше.',
  };
  if (message && Object.hasOwn(known, message)) return known[message];
  if (message) return message;
  if (status === 429) return 'Забагато запитів. Спробуйте трохи пізніше.';
  if (status === 403) return 'Запит відхилено сервером.';
  if (status === 404) return 'Запитаний ресурс не знайдено.';
  if (status >= 500) return 'Сервіс тимчасово недоступний. Спробуйте ще раз за хвилину.';
  return 'Запит не вдалося завершити.';
}

declare global { interface Window { __nsIdentity?: Promise<Response> } }
// One-shot handoff of the identity request that components/early-identity.tsx starts during HTML parsing.
function earlyResponse(path: string, init?: RequestInit) {
  if (path !== 'identity' || init?.method || typeof window === 'undefined') return undefined;
  const pending = window.__nsIdentity;
  window.__nsIdentity = undefined;
  return pending;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await earlyResponse(path, init) ?? await fetch(`/api/${path}`, { ...init, cache: init?.cache ?? ((!init?.method||init.method==='GET')&&/^(outages|service-map|incident-map|speed-community)(\?|$)/.test(path)?'default':'no-store'), signal: init?.signal ?? AbortSignal.timeout(26_000) });
  let value;
  try { value = await response.json(); }
  catch(error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('Сервер повернув некоректну відповідь.');
  }
  if(response.ok && path==='identity' && !validProfile(value)) throw new Error('Сервер повернув некоректну відповідь.');
  if (!response.ok) throw new Error(localizedApiError(response.status, value?.error));
  return value as T;
}

export const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export function userMessage(error: unknown) {
  if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) return 'Перевірка перевищила час очікування.';
  if (error instanceof TypeError) return 'Не вдалося з’єднатися із сервером.';
  return error instanceof Error ? error.message : 'Перевірка не завершилася.';
}

export function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(typeof document==='undefined'?'uk-UA':document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' });
}


import { nodeCity, endpoints, type NodeId } from './nodes';
const remoteOptions = { credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' } as const;

export async function latencySample(signal?: AbortSignal, id: NodeId = 'local',override?:NonNullable<ReturnType<typeof endpoints>>) {
  try {
    const start = performance.now();
    const timeout = AbortSignal.timeout(1800);
    const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const server = override??endpoints(id);
    if (server) {
      const response = await fetch(server.echo, { ...remoteOptions, method:id==='kyiv'?'HEAD':'GET', signal: limit });
      if (nodeCity(id) && response.headers.get('x-netscope-city')!==nodeCity(id)) return null;
      if (!response.ok || (await response.arrayBuffer()).byteLength !== 0) return null;
    } else await api('echo', { signal: limit });
    return performance.now() - start;
  } catch { return null; }
}

export async function quickLatency(signal?:AbortSignal, short=false) {
  const attempts=short?3:7;
  await latencySample(signal);
  const values: number[] = [],changes:number[]=[];
  let previous:number|null=null;
  for (let i = 0; i < attempts && !signal?.aborted; i++) {
    const sample = await latencySample(signal);
    if (sample !== null) values.push(sample);
    if(sample!==null&&previous!==null)changes.push(Math.abs(sample-previous));
    previous=sample;
  }
  const jitter=changes.length>=(short?2:3)?changes.reduce((sum,n)=>sum+n,0)/changes.length:null;
  return { attempts, jitter, ms: values.length >= (short?3:5) ? median(values) : null, count: values.length, at: new Date().toISOString() };
}

import {adaptiveBytes,distribution,steady,chunkSize,idleStats,loadedGrade,score,modes,MiB} from './performance';
import type {Direction,SpeedMode} from './contracts';
import {selectNode,probeDownload,probeUpload,uploadProbeMiB,type ProbeUsage} from './node-selection';
import {latencyV3,runPool,ramp,phaseBudget,estimate,type Point,type Grow} from './speed-v3';
import {downloadShared} from './shared-download';

export const speedStages = ['Початкова затримка', 'Завантаження', 'Віддача'] as const;
export type SpeedProgress={ping?:number;download?:number;stage:number;currentMbps:number;failedAt?:number[];samples:number[];latency?:(number|null)[]};
export async function compareNodes(signal:AbortSignal,options?:Parameters<typeof selectNode>[3],usage?:ProbeUsage){
 return selectNode(signal,(id,stop)=>latencySample(stop,id),(id,stop)=>probeDownload(id,stop,usage),{
   ...options,upload:options?.eco?undefined:async(id,stop)=>{
     const rate=await probeUpload(id,stop);
     if(usage&&rate!==null)usage.upload+=uploadProbeMiB*MiB;
     return rate;
   }
 });
}

function sendUpload(url:string,body:Blob,signal:AbortSignal,token:string,id:NodeId,progress:(bytes:number)=>void){
 return new Promise<void>((resolve,reject)=>{
   signal.throwIfAborted();
   const xhr=new XMLHttpRequest();
   const abort=()=>xhr.abort();
   const failed=()=>reject(new Error('Віддачу тестових даних не завершено.'));
   xhr.open('POST',url);
   if(token)xhr.setRequestHeader('x-speed-token',token);
   if(id!=='kyiv')xhr.upload.onprogress=e=>progress(Math.min(body.size,e.loaded));
   xhr.onabort=xhr.onerror=xhr.ontimeout=failed;
   xhr.onloadend=()=>signal.removeEventListener('abort',abort);
   xhr.onload=()=>{
     if(xhr.status<200||xhr.status>=300||new URL(xhr.responseURL).origin!==new URL(url,location.href).origin)return failed();
     if(id==='cloud'&&Number(xhr.getResponseHeader('cf-meta-upload-bytes'))!==body.size)return failed();
     if(nodeCity(id)&&xhr.getResponseHeader('x-netscope-city')!==nodeCity(id))return failed();
     if(token||nodeCity(id)){
       try{if(JSON.parse(xhr.responseText).bytes!==body.size)return failed()}catch{return failed()}
     }
     progress(body.size);
     resolve();
   };
   signal.addEventListener('abort',abort,{once:true});
   xhr.send(body);
 });
}

export async function runSpeed(onProgress:(progress:SpeedProgress)=>void,signal:AbortSignal,mode:SpeedMode,id:NodeId,streams:number,budgetMiB:number,override?:NonNullable<ReturnType<typeof endpoints>>,version:1|2|2.1|3=1):Promise<SpeedResult>{
 const server=override??endpoints(id), plan=modes[mode];
 const v2=version>=2,v3=version===3;
 const dynamic=v3&&streams===0&&!!server;
 if(!streams)streams=dynamic?2:3;
 const adaptive=version===2.1&&mode==='adaptive';
 const hardLimit=Math.min(plan.cap,budgetMiB,server?plan.cap:32)*MiB/2;
 const session=server?{token:'',node:server.name}:await api<{token:string;node:string}>('speed-session',{...post(),signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
 let interrupted=typeof document!=='undefined'&&document.hidden;
 const visibility=()=>{interrupted ||= document.hidden};
 if(typeof document!=='undefined')document.addEventListener('visibilitychange',visibility);
 try{
 onProgress({stage:0,currentMbps:0,samples:[]});
 if(v2&&server)await Promise.all(Array.from({length:streams},()=>latencySample(signal,id,override)));
 else await latencySample(signal,id,override);
 const idle:(number|null)[]=[];
 for(let i=0;i<plan.probes;i++){
   signal.throwIfAborted();
   idle.push(await latencySample(signal,id,override));
   const probe=idle[i];
   if(probe!==null)onProgress({stage:0,currentMbps:0,samples:[],ping:probe});
   if(i===2&&idle.every(n=>n===null))throw Error('Вузол не відповідає. Виберіть інший сервер.');
 }
 const stats=v3?latencyV3(idle):idleStats(idle);
 const seed=crypto.getRandomValues(new Uint8Array(65536));
 const payload=new Blob(Array(128).fill(seed));
 let completedDown:number|undefined;
 async function phase(stage:1|2){
   const down=stage===1;
   const scaler=ramp(plan.seconds,mode==='eco'?2:6);
   let expand:Grow=()=>{};
   const attach=(grow:Grow)=>{expand=grow};
   const points:Point[]=[{ms:0,bytes:0}];
   let budget=hardLimit,calibrated=false;
   const failedAt:number[]=[],samples:number[]=[],latency:(number|null)[]=[],loaded:number[]=[];
   let attempts=0,failed=0,bytes=0,reserved=0,requests=0,capped=false;
   let lastLatency:number|null=null;
   const end=new AbortController();
   const stop=AbortSignal.any([end.signal,signal]);
   onProgress({stage,currentMbps:0,samples:[],ping:stats.idle??undefined,download:completedDown});
   const start=performance.now();
   let deadline=start+plan.seconds*1000,early=false;
   const ping=async()=>{
     while(!stop.aborted&&performance.now()<deadline){
       const sample=await latencySample(stop,id,override);
       if(stop.aborted)return;
       attempts++;
       if(sample!==null){loaded.push(sample);lastLatency=sample}else {failed++;failedAt.push(samples.length)}
       await new Promise(resolve=>setTimeout(resolve,server?135:420));
     }
   };
   void ping();
   let last=start,lastBytes=0,cutTime=start,cutBytes=0;
   const observe=()=>{
     const ms=performance.now()-start;
     if(ms<=points.at(-1)!.ms)return;
     points.push({ms,bytes});
     if(stop.aborted||start+ms>=deadline)return;
     if((mode==='adaptive'||mode==='pro')&&ms>=1500&&bytes>0){
       const forecast=phaseBudget(bytes,ms,plan.seconds,hardLimit);
       const floor=Math.min(hardLimit,64*MiB);
       budget=Math.max(reserved,bytes,calibrated?budget:floor,forecast);
       calibrated=true;
     }
     if(dynamic&&bytes<budget&&(down&&id==='kyiv'||reserved<budget))
       expand(scaler.update(ms,bytes));
   };
   const monitor=v3?setInterval(observe,100):undefined;
   const tick=()=>{
     const now=performance.now();
     if(now-last<175)return;
     const currentMbps=!down&&id==='kyiv'?8*bytes/(now-start)/1000:8*(bytes-lastBytes)/(now-last)/1000;
     last=now;lastBytes=bytes;
     if(cutTime===start&&now-start>=750){cutTime=now;cutBytes=bytes}
     samples.push(currentMbps);latency.push(lastLatency);lastLatency=null;
     if(v2&&server&&!early&&(down||id!=='kyiv')&&
         (mode==='eco'||mode==='quick'||mode==='auto')&&now-start>=(mode==='eco'?2000:mode==='auto'?4000:3000)
         &&steady(samples,mode==='eco'?6:10)){
       early=true;deadline=now;
     }
     onProgress({stage,currentMbps,ping:stats.idle??undefined,download:completedDown,failedAt:failedAt.slice(),samples:samples.slice(),latency:latency.slice()});
   };
   const timer=setInterval(tick,250);
   const worker=async()=>{
     const libre=down&&server&&!nodeCity(id)&&id!=='cloud'&&id!=='kyiv';
     const unit=libre?MiB:65536;
     const share=Math.floor(budget/streams/unit)*unit;
     let size=down&&id==='kyiv'?share:server&&v2&&(!down||id==='cloud')?MiB:server?unit* (libre?1:v2?4:2):4*MiB;
     while(!stop.aborted&&performance.now()<deadline){
       if(adaptive&&!calibrated&&performance.now()-start>=850&&bytes>0){
           calibrated=true;
           budget=Math.max(reserved,adaptiveBytes(8*bytes/(performance.now()-start)/1000,hardLimit));
         }
         if(!server&&requests>=4||requests>=(mode==='gigabit'||adaptive||v3?400:200)||reserved+unit>budget){capped=true;break}
       const t=performance.now();
       const n=Math.min(size,Math.floor((budget-reserved)/unit)*unit);
       reserved+=n;requests++;
       const timeout=AbortSignal.any([stop,AbortSignal.timeout(Math.ceil(deadline-t)+8000)]);
       let done=0;
       if(down){
         const url=!server?'/api/download?bytes='+n:id==='kyiv'?server.down+'&n='+Math.random():
           server.down.replace(/(bytes|ckSize)=\d+/,libre?'ckSize='+n/MiB:'bytes='+n);
         const response=await fetch(url,{...remoteOptions,headers:server?{}:{'x-speed-token':session.token},signal:timeout});
         if((nodeCity(id)&&response.headers.get('x-netscope-city')!==nodeCity(id))||!response.ok||!response.body||response.headers.get('content-type')?.includes('text/html'))throw Error('Завантаження тестових даних не вдалося.');
         const reader=response.body.getReader();
         for(;;){
           const part=await reader.read();
           if(part.done)break;
           done+=part.value.length;
           bytes+=part.value.length;
           if(id==='kyiv'&&done>=n||performance.now()>=deadline){
             void reader.cancel().catch(()=>{});
             break;
           }
           if(done>n)throw Error('Завеликий обсяг тестових даних.');
         }
         if(done<n&&performance.now()<deadline)throw Error('Отримано неповні тестові дані.');
         if(done>n)reserved+=done-n;
       }else{
         await sendUpload(server?.up??'/api/upload',payload.slice(0,n),timeout,session.token,id,x=>{bytes+=x-done;done=x});
       }
       if(!done)throw Error('Отримано неповні тестові дані.');
       const elapsed=performance.now()-t;
       // Cloudflare can reject larger adaptive downloads with HTTP 403.
       const max=server?8*MiB:4*MiB;
       size=down&&id==='kyiv'?share:
          Math.max(unit,Math.round(chunkSize(done,elapsed,max)/unit)*unit);
       if(!down&&performance.now()+Math.max(50,elapsed*size/done)>deadline){
         if(!v2||deadline-performance.now()<250)break;
         size=Math.min(size,Math.floor((deadline-performance.now())*(adaptive ? .92 : .8)*done/elapsed/unit)*unit);
         if(size<unit)break;
       }
     }
   };
   try{
     if(v2&&down&&id==='kyiv'){
       // This endpoint serves a fixed file. Share the byte limit across readers
       // so one slow connection cannot hold the others idle.
       capped=await downloadShared(streams,stop,()=>deadline,
         signal=>fetch(server!.down+'&n='+Math.random(),{...remoteOptions,signal}),
         received=>{
           bytes+=Math.min(received,budget-bytes);
           const elapsed=performance.now()-start;
           if(adaptive&&!calibrated&&elapsed>=850){
             calibrated=true;
             budget=Math.max(bytes,adaptiveBytes(8*bytes/elapsed/1000,hardLimit));
           }
           return bytes>=budget;
         },attach);
     }else await runPool(streams,worker,attach);
     signal.throwIfAborted();
     tick();
     const finish=performance.now(),duration=Math.max(1,finish-start);
     if(v3)points.push({ms:duration,bytes});
     if(bytes<1024)throw Error('Отримано неповні тестові дані.');
     const mean=8*bytes/duration/1000;
     if(!down&&id==='kyiv'&&samples.length)samples[samples.length-1]=mean;
     const stable=cutBytes>0&&bytes>cutBytes&&finish-cutTime>=1500?8*(bytes-cutBytes)/(finish-cutTime)/1000:null;
     const seconds=samples.slice(3).map((_,i)=>samples.slice(i,i+4).reduce((a,b)=>a+b,0)/4);
     const stageData:Direction={early,distribution:v2&&(down||id!=='kyiv')?distribution(samples.slice(3)):undefined,failedAt,mean,stable:!down&&id==='kyiv'?null:stable,peak:seconds.length&&(down||id!=='kyiv')?Math.max(...seconds):null,samples,latency,duration,bytes,loadedCount:loaded.length,attempts,failed,capped};
     if(v3){
       stageData.parallel=dynamic?scaler.count:streams;
       // XHR progress includes browser buffering. Wait for all POST acknowledgements.
       const computed=down?estimate(points):undefined;
       stageData.estimate=computed?.trimmed;
       stageData.slices=computed?.slices;
     }
     return {stageData,loaded:loaded.length>=3?median(loaded):null};
   }finally{clearInterval(monitor);clearInterval(timer);end.abort()}
 }
 const dl=await phase(1);
 completedDown=dl.stageData.estimate??dl.stageData.mean;
 if(v3){await new Promise(resolve=>setTimeout(resolve,500));signal.throwIfAborted()}
 const ul=await phase(2);
 const result:SpeedResult={
   version,uploadConfirmation:!server||nodeCity(id)?'body':id==='cloud'?'header':'status',...stats,observedAt:new Date().toISOString(),serverId:id,node:session.node,external:!!server&&!override,mode,streams,interrupted,
   stages:[dl.stageData,ul.stageData],
   ...(v3?{dynamic,meanDownload:dl.stageData.mean,meanUpload:ul.stageData.mean,
      streams:Math.max(dl.stageData.parallel!,ul.stageData.parallel!)}:{}),
   download:dl.stageData.estimate??dl.stageData.mean,upload:ul.stageData.estimate??ul.stageData.mean,
   downloadLatency:dl.loaded,uploadLatency:ul.loaded,
   bytesTransferred:dl.stageData.bytes+ul.stageData.bytes
 };
 result.grade=loadedGrade(result);result.score=score(result);
 return result;
 }finally{if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility)}
}

export type ClientDeviceInfo = {
  browser: string;
  engine: string;
  os: string;
  platform: string;
  userAgent: string;
  resolution: string;
  viewport: string;
  pixelRatio: number;
  colorDepth: number;
  timezone: string;
  utcOffset: string;
  languages: string[];
  cores: number | null;
  memoryGb: number | null;
  gpuVendor: string | null;
  gpuRenderer: string | null;
  touchPoints: number;
  cookiesEnabled: boolean;
  doNotTrack: string;
  connectionType: string | null;
  webrtcSupported: boolean;
  websocketSupported: boolean;
  canvasHash: string | null;
};

function detectGpu(): { vendor: string | null; renderer: string | null } {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl') as WebGLRenderingContext | null;
    if (!gl) return { vendor: null, renderer: null };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      return {
        vendor: String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '') || null,
        renderer: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') || null,
      };
    }
    return {
      vendor: String(gl.getParameter(gl.VENDOR) || '') || null,
      renderer: String(gl.getParameter(gl.RENDERER) || '') || null,
    };
  } catch {
    return { vendor: null, renderer: null };
  }
}

function quickCanvasHash(): string | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 36;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.textBaseline = 'top';
    ctx.font = '14px Arial, sans-serif';
    ctx.fillStyle = '#76ecd9';
    ctx.fillRect(4, 4, 90, 22);
    ctx.fillStyle = '#112d2c';
    ctx.fillText('NetScope-FP-2IP', 8, 8);
    const data = canvas.toDataURL();
    let hash = 2166136261;
    for (let i = 0; i < data.length; i++) {
      hash ^= data.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
  } catch {
    return null;
  }
}

export function clientDevice(graphics=false): ClientDeviceInfo {
  const ua = navigator.userAgent;
  const edge = /(?:Edg|EdgA|EdgiOS)\/([\d.]+)/.exec(ua);
  const opera = /(?:OPR|Opera)\/([\d.]+)/.exec(ua);
  const firefox = /(?:Firefox|FxiOS)\/([\d.]+)/.exec(ua);
  const chrome = /(?:Chrome|CriOS)\/([\d.]+)/.exec(ua);
  const safari = /Version\/([\d.]+).*Safari/.exec(ua);

  const browser = edge ? `Microsoft Edge ${edge[1]}`
    : opera ? `Opera ${opera[1]}`
      : firefox ? `Firefox ${firefox[1]}`
        : chrome ? `Chrome ${chrome[1]}`
          : safari ? `Safari ${safari[1]}`
            : 'Невідомий браузер';

  const engine = /Gecko\/\d/.test(ua) && /Firefox/.test(ua) ? 'Gecko'
    : /AppleWebKit/.test(ua) && /Chrome|Edg|OPR/.test(ua) ? 'Blink'
      : /AppleWebKit/.test(ua) ? 'WebKit'
        : 'Невідомий';

  const winVer = /Windows NT ([\d.]+)/.exec(ua)?.[1];
  const winMap: Record<string, string> = { '10.0': 'Windows 10/11', '6.3': 'Windows 8.1', '6.2': 'Windows 8', '6.1': 'Windows 7' };
  const macVer = /Mac OS X ([\d_]+)/.exec(ua)?.[1]?.replace(/_/g, '.');
  const androidVer = /Android ([\d.]+)/.exec(ua)?.[1];
  const iosVer = /OS ([\d_]+) like Mac OS X/.exec(ua)?.[1]?.replace(/_/g, '.');

  const os = androidVer ? `Android ${androidVer}`
    : iosVer ? `iOS ${iosVer}`
      : winVer ? (winMap[winVer] || `Windows NT ${winVer}`)
        : macVer ? `macOS ${macVer}`
          : /Linux/.test(ua) ? 'Linux'
            : 'Невідома ОС';

  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '−';
  const absMin = Math.abs(offsetMin);
  const utcOffset = `UTC${sign}${String(Math.floor(absMin / 60)).padStart(2, '0')}:${String(absMin % 60).padStart(2, '0')}`;

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; downlink?: number; rtt?: number };
    globalPrivacyControl?: boolean;
  };
  const conn = nav.connection;
  const connectionType = conn
    ? [conn.effectiveType ? 'Клас ' + conn.effectiveType.toUpperCase() : null, conn.downlink ? `~${conn.downlink} Мбіт/с` : null, conn.rtt ? `RTT ${conn.rtt} мс` : null].filter(Boolean).join(' · ')
    : null;

  const gpu = graphics ? detectGpu() : {vendor:null,renderer:null};
  const dnt = navigator.doNotTrack === '1' || nav.globalPrivacyControl === true ? 'Увімкнено' : navigator.doNotTrack === '0' ? 'Вимкнено' : 'Не задано';

  return {
    browser,
    engine,
    os,
    platform: navigator.platform || '—',
    userAgent: ua,
    resolution: `${window.screen.width} × ${window.screen.height}`,
    viewport: `${window.innerWidth} × ${window.innerHeight}`,
    pixelRatio: Number((window.devicePixelRatio || 1).toFixed(2)),
    colorDepth: window.screen.colorDepth || 24,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '—',
    utcOffset,
    languages: [...(navigator.languages || [navigator.language])].filter(Boolean),
    cores: navigator.hardwareConcurrency ?? null,
    memoryGb: nav.deviceMemory ?? null,
    gpuVendor: gpu.vendor,
    gpuRenderer: gpu.renderer,
    touchPoints: navigator.maxTouchPoints || 0,
    cookiesEnabled: navigator.cookieEnabled,
    doNotTrack: dnt,
    connectionType,
    webrtcSupported: typeof RTCPeerConnection !== 'undefined',
    websocketSupported: typeof WebSocket !== 'undefined',
    canvasHash: graphics ? quickCanvasHash() : null,
  };
}
