import {median} from '../contracts';
import {ids} from '../nodes';
import {ApiFailure,bodyObject,limited,once,rateKey,shared} from './base';
import {identity} from './identity';

import {aggregate,invalidateAggregate} from './aggregate-cache';
export type Contribution={city:string;asn:number;name:string;mobile:boolean;download:number;upload:number;day:number};
let memory:Contribution[]=[];
const dayMs=86400000;
const key='netscope:speed:v1:';
export function summarize(items:Contribution[],today:number){
 const groups=new Map<string,Contribution[]>();
 for(const item of items){
   if(item.day>today||item.day<=today-30)continue;
   const id=JSON.stringify([item.city,item.asn,item.mobile]);
   if(!groups.has(id))groups.set(id,[]);
   groups.get(id)!.push(item);
 }
 return Array.from(groups.values()).filter(g=>g.length>=10).map(g=>{
   const {city,asn,name,mobile}=g[0];
   return {city,asn,name,mobile,count:g.length,download:median(g.map(r=>r.download))!,upload:median(g.map(r=>r.upload))!};
 }).sort((a,b)=>b.download-a.download);
}
export async function speedCommunity(request:Request){
 const today=Math.floor(Date.now()/dayMs);
 const view='speed-ranking:v2:'+today;
 if(request.method==='POST'){
   await limited(request,'speed-contribute',6,120,3600);
   const {consent,mobile,serverId,download,upload}=await bodyObject(request);
   const valid=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>0&&n<=10000;
   if(consent!==true||typeof mobile!=='boolean'||!ids.some(id=>id===serverId&&id!=='local')||!valid(download)||!valid(upload))
     throw new ApiFailure(400,'Перевірте дані та згоду.');
   const profile=await identity(request);
   if(profile.countryCode!=='UA'||!profile.city||!profile.asn)
     throw new ApiFailure(422,'Немає даних про місто або ASN в Україні.');
   if(!await once('speed-vote:'+today+':'+rateKey(request),86400))throw new ApiFailure(429,'Вимір за сьогодні вже враховано.');
   const storage=await shared();
   const item={city:profile.city,asn:profile.asn,name:profile.isp||profile.organization||'',mobile,download:Math.round(download*10)/10,upload:Math.round(upload*10)/10,day:today};
   if(storage)await storage.multi().lPush(key+today,JSON.stringify(item)).lTrim(key+today,0,999).expireAt(key+today,(today+30)*86400).exec();
   else memory=[item,...memory.filter(r=>r.day>today-30)].slice(0,10000);
   await invalidateAggregate(view);
   return {accepted:true};
 }
 await limited(request,'speed-ranking',20,240);
 return aggregate(view,60,async()=>{
 const storage=await shared();
 const items=storage?(await Promise.all(Array.from({length:30},(_,i)=>storage.lRange(key+(today-i),0,999)))).flat().map(row=>JSON.parse(row) as Contribution):memory;
 return {version:1,days:30,minimum:10,rows:summarize(items,today)};
 });
}
