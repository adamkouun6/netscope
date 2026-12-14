import {catalog} from '../service-signals';
import {regions,type GeoAvailability,type RegionResult} from '../geo-availability';
import {ApiFailure,cached,readBounded,saveCache} from './base';

const root='https://api.globalping.io/v1/measurements';
const inFlight=new Map<string,Promise<GeoAvailability>>();
const unavailable=()=>new ApiFailure(503,'Географічні виміри тимчасово недоступні.');
const quota=()=>new ApiFailure(429,'Ліміт безкоштовних перевірок вичерпано. Спробуйте пізніше.');

export function siteHost(name:unknown){
 if(typeof name!=='string'||!Object.hasOwn(catalog,name))throw new ApiFailure(400,'Виберіть сервіс із каталогу.');
 return catalog[name].geoHost??catalog[name].host;
}

type Result={probe?:{country?:string};result?:{status?:string;statusCode?:number;timings?:{total?:number};failureSource?:string;rawOutput?:string}};
function failure(sample?:Result){
 if(!sample)return 'missing';
 const r=sample.result;
 if(r?.status==='in-progress')return 'pending';
 if(r?.status==='offline')return 'offline';
 if(r?.status==='failed'&&typeof r.rawOutput==='string'&&/timed out|timeout/i.test(r.rawOutput))return 'timeout';
 if(r?.failureSource==='target'||r?.failureSource==='resolver'||r?.failureSource==='internal')return r.failureSource;
 return 'unknown';
}
type Measurement={status:string;target:string;type:string;results:Result[]};
export function normalize(data:Measurement,host:string,at:number):GeoAvailability{
 if(data.target!==host||data.type!=='http'||!Array.isArray(data.results))throw unavailable();
 const rows=regions.map((cc):RegionResult=>{
   const sample=data.results.find(r=>r.probe?.country===cc);
   const result=sample?.result;
   const code=result?.statusCode;
   const ms=result?.timings?.total;
   if(result?.status!=='finished'||code===undefined||!Number.isInteger(code)||code<200||code>599)
     return {cc,state:sample?'unknown':'missing',code:null,ms:null,reason:failure(sample)};
   const state=code<300?'ok':code<400?'redirect':code<500?'limited':'error';
   return {cc,state,code,ms:typeof ms==='number'&&Number.isFinite(ms)&&ms>=0?Math.round(ms):null};
 });
 return {host,at,rows};
}

async function request(url:string,signal:AbortSignal,body?:string,etag?:string){
 const response=await fetch(url,{
   method:body?'POST':'GET',body,redirect:'error',cache:'no-store',signal,
   headers:{'User-Agent':'NetScope/3.0 (https://netscope.org.uk/)','Accept':'application/json',
    'Accept-Encoding':'gzip',...(body&&{'Content-Type':'application/json'}),...(etag&&{'If-None-Match':etag})}
 });
 if(response.status===304)return null;
 if(!response.ok){
   await response.body?.cancel();
   if(response.status===429){
     const delay=Number(response.headers.get('X-RateLimit-Reset')||response.headers.get('retry-after'));
     await saveCache('globalping-throttled',true,delay>0&&delay<=3600?Math.ceil(delay):300);
     throw quota();
   }
   throw unavailable();
 }
 const data=JSON.parse(new TextDecoder().decode(await readBounded(response.body,256000)));
 return {data,etag:response.headers.get('etag')??undefined};
}

export async function remainingTests():Promise<number>{
 if(await cached('globalping-throttled'))return 0;
 const response=await request('https://api.globalping.io/v1/limits',AbortSignal.timeout(6000));
 const left=response?.data?.rateLimit?.measurements?.create?.remaining;
 if(!Number.isSafeInteger(left)||left<0)throw unavailable();
 return left;
}

async function run(host:string,path:string,countries:readonly string[]=regions):Promise<GeoAvailability>{
 if(await cached('globalping-throttled'))throw quota();
 const at=Date.now();
 const signal=AbortSignal.timeout(25000);
 // The public Diia homepage rejects HEAD even when its GET succeeds.
 const method=host==='diia.gov.ua'?'GET':'HEAD';
 try{
   const start=await request(root,signal,JSON.stringify({
     type:'http',target:host,locations:countries.map(country=>({country,limit:1})),
     measurementOptions:{protocol:'HTTPS',request:{method,path}}
   }));
   const id=start?.data?.id;
   if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/.test(id))throw unavailable();
   let etag:string|undefined;
   let latest:Measurement|undefined;
   for(let i=0;i<40&&Date.now()-at<23000;i++){
     await new Promise(resolve=>setTimeout(resolve,550));
     let reply;
     try{reply=await request(root+'/'+id,signal,undefined,etag)}
     catch(error){
       if(!latest||error instanceof ApiFailure&&error.status===429)throw error;
       break;
     }
     if(!reply)continue;
     etag=reply.etag;
     const data:Measurement=reply.data;
     if(data.status!=='finished'&&data.status!=='in-progress')throw unavailable();
     latest=data;
     if(data.status==='finished')break;
   }
   if(!latest)throw unavailable();
   return {...normalize(latest,host,at),method,path};
 }catch(e){
   if(e instanceof ApiFailure)throw e;
   throw unavailable();
 }
}

export async function retryInstagramUA(){
 const result=await run(siteHost('Instagram'),catalog.Instagram.geoPath??'/', ['UA']);
 return {at:result.at,row:result.rows.find(r=>r.cc==='UA')!};
}

export function geoAvailability(name:unknown){
 const host=siteHost(name);
 const path=catalog[String(name)].geoPath??'/';
 const key=host+path;
 const active=inFlight.get(key);
 if(active)return active;
 const promise=run(host,path).finally(()=>inFlight.delete(key));
 inFlight.set(key,promise);
 return promise;
}
