import {cached,saveCache} from './base';

type Report = {at:number; feeds:{available:boolean}[]};
const maxAge=240_000;

// One refresh per report per Node process. Redis retains the original timestamp
// across restarts. A failed refresh never resets the age of a good snapshot.
export function reportCache<T extends Report>(key:string,load:(at:number)=>Promise<T>,now=Date.now){
  let latest:T|undefined;
  let pending:Promise<T>|undefined;
  let retryAt=0;

  function refresh(){
    if(!pending){
      pending=load(now()).then(async value=>{
        if(!value.feeds.some(feed=>feed.available)){
          retryAt=now()+30_000;
          if(latest && now()-latest.at<maxAge)return latest;
        }else retryAt=0;
        latest=value;
        await saveCache(key,value,maxAge/1000);
        return value;
      }).catch(error=>{
        retryAt=now()+30_000;
        throw error;
      }).finally(()=>{pending=undefined;});
    }
    return pending;
  }

  return async function read():Promise<T>{
    if(!latest){
      const stored=await cached<T>(key);
      if(stored && !latest)latest=stored;
    }
    const age=latest ? now()-latest.at : Infinity;
    if(!latest || age<0 || age>=maxAge)return refresh();
    const freshFor=latest.feeds.some(f=>f.available)?115_000:30_000;
    if(age>=freshFor && now()>=retryAt){
      void refresh().catch(()=>console.warn('Report refresh failed',key));
    }
    return latest;
  };
}
