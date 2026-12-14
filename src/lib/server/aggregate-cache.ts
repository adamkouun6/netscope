import {cached,saveCache,forgetCache} from './base';

// A bounded set of shared views, never keyed by visitors or query parameters.
const views=new Map<string,{expires:number;result:Promise<unknown>}>();
export async function aggregate<T>(key:string,seconds:number,build:()=>Promise<T>):Promise<T>{
  const time=Date.now();
  const hit=views.get(key);
  if(hit&&hit.expires>time)return hit.result as Promise<T>;
  for(const [k,v] of views)if(v.expires<=time)views.delete(k);
  const entry={expires:Infinity,result:Promise.resolve().then(async()=>{
    const data=await cached<T>('aggregates:'+key);
    if(data!==null)return data;
    const result=await build();
    if(views.get(key)===entry)await saveCache('aggregates:'+key,result,seconds);
    return result;
  })};
  views.set(key,entry);
  try{
    const result=await entry.result;
    entry.expires=Date.now()+Math.min(seconds*1000,3000);
    return result;
  }catch(error){
    if(views.get(key)===entry)views.delete(key);
    throw error;
  }
}
export async function invalidateAggregate(key:string){
  views.delete(key);
  await forgetCache('aggregates:'+key);
}
