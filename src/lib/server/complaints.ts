import {type Complaint,validComplaint,complaintDetails} from '../service-data';
import {ApiFailure,bodyObject,limited,once,rateKey,shared} from './base';
import {aggregate,invalidateAggregate} from './aggregate-cache';
const key='netscope:reports:v1';
let reports:Complaint[]=[];
export async function complaints(request?:Request) {
  const view="city-reports:v2";
  const at=Date.now();
  const since=at-86400000;
  if(request) {
    await limited(request,'city-reports',6,120,3600);
    const {city,service,platform,problem}=await bodyObject(request);
    const details=complaintDetails(platform,problem);
    if(!details)throw new ApiFailure(400,'Виберіть платформу та проблему зі списку.');
    if(!validComplaint(city,service)||typeof service!=='string') throw new ApiFailure(400,'Виберіть сервіс та місто зі списку.');
    if(!await once('report:'+rateKey(request)+':'+service,3600)) throw new ApiFailure(429,'Повідомлення про цей сервіс уже прийнято протягом останньої години.');
    const storage=await shared();
    const item={city,service,at,...details};
    if(storage) await storage.multi().lPush(key,JSON.stringify(item)).lTrim(key,0,2999).expire(key,86400).exec();
    else reports=[item,...reports].slice(0,3000);
    await invalidateAggregate(view);
  }
  const items=await aggregate(view,15,async()=>{
    const storage=await shared();
    reports=reports.filter(r=>r.at>since);
    const rows:Complaint[]=storage?(await storage.lRange(key,0,2999)).map(s=>JSON.parse(s)):reports;
    return rows;
  });
  return items.filter(r=>r.at>since).map(r=>({...r,at:Math.floor(r.at/3600000)*3600000}));
}
