import {cities,uaCities,geantLines,type NetworkView,type RouteInfo} from '../backbone';
import {aggregate} from './aggregate-cache';
import {ApiFailure,upstream,upstreamText} from './base';

// Published legend at https://backbone-map.geant.org/ui/map/capacity
const colors=['magenta','orange','yellow','light_purple','purple','dark_blue','grey'];
export function decodeGeant(line:RouteInfo,[status,cap,load,traffic]:string[]):RouteInfo{
 const state=['up','down','degraded'].includes(status)?status:'unknown';
 return {...line,state,active:state==='up'?1:0,
   capacity:[1600,800,400,300,200,100][colors.indexOf(cap)]??null,
   load:['80–100','60–80','40–60','20–40','0–20'][colors.indexOf(load)]??null,
   peak:['800–1600','400–800','200–400','100–200','50–100','10–50','0–10'][colors.indexOf(traffic)]??null};
}

type Snapshot={generatedAt:string;pops:{code:string;metro:string}[];links:{
 type:string;a:{pop:string};b:{pop:string};capacityGbps:number;
 metrics?:{status:string;utilIn:number;utilOut:number;lastUpdated:string}
}[]};
type Latency={pairs:{a:string;b:string;rttMs:number}[]};
const pair=(a:string,b:string)=>[a,b].sort().join(':');
export function metroLines(data:Snapshot,latency:Latency|null):RouteInfo[]{
 const sites=new Map(data.pops.map(({code,metro})=>[code,metro==='CHI'?'CHI_US':metro==='SGP'?'SIN':metro]));
 const rtts=new Map(latency?.pairs.map(p=>[pair(p.a,p.b),p.rttMs]));
 const groups=new Map<string,RouteInfo>();
 for(const l of data.links){
   if(l.type!=='backbone')continue;
   const [a,b]=[sites.get(l.a.pop),sites.get(l.b.pop)].sort();
   if(!a||!b||a===b||!Object.hasOwn(cities,a)||!Object.hasOwn(cities,b))continue;
   const id=pair(a,b);
   const row:RouteInfo=groups.get(id)??{id,a,b,capacity:0,count:0,active:0,load:null,state:'up'};
   row.count++;
   if(row.capacity!==null)row.capacity=Number.isFinite(l.capacityGbps)?row.capacity+l.capacityGbps:null;
   if(l.metrics?.status==='up')row.active++;
   else if(l.metrics?.status!=='down')row.state='unknown';
   const util=Math.max(l.metrics?.utilIn??-1,l.metrics?.utilOut??-1);
   if(util>=0&&util<=1&&util>Number(row.load??-1))row.load=String(util);
   const rtt=rtts.get(pair(l.a.pop,l.b.pop));
   if(rtt!=null&&Number.isFinite(rtt))row.rtt=Math.min(rtt,row.rtt??Infinity);
   const at=l.metrics?.lastUpdated;
   if(at&&Number.isFinite(Date.parse(at))&&(!row.updated||at<row.updated))row.updated=at;
   groups.set(id,row);
 }
 return Array.from(groups.values(),r=>{
   const n=Number(r.load);
   return {...r,state:r.state==='unknown'?'unknown':r.active===r.count?'up':r.active?'degraded':'down',
     load:r.load===null?null:n<.25?'<25':n<.4?'25–40':n<.55?'40–55':n<.65?'55–65':n<.8?'65–80':'80–100'};
 }).sort((a,b)=>(b.capacity??0)-(a.capacity??0));
}

type RttMap={features:{geometry:{type:string};properties:{name:string;weight?:number}}[]};
export function retnLines(data:RttMap):RouteInfo[]{
 const lines=new Map<string,RouteInfo>();
 for(const f of data.features){
   if(f.geometry?.type!=='LineString')continue;
   const match=/^UA\.([A-Z]{3})-UA\.([A-Z]{3})$/.exec(f.properties?.name);
   if(!match)continue;
   const [a,b]=match.slice(1).sort();
   if(a===b||!Object.hasOwn(uaCities,a)||!Object.hasOwn(uaCities,b))continue;
   const id=pair(a,b),value=f.properties.weight;
   const rtt=typeof value==='number'&&Number.isFinite(value)&&value>0?value:null;
   if(lines.get(id)?.rtt==null)lines.set(id,{id,a,b,rtt,capacity:null,load:null,state:'unknown',count:1,active:0});
 }
 return [...lines.values()].sort((x,y)=>x.id.localeCompare(y.id));
}

export async function backbone(id:string):Promise<NetworkView>{
 // Leave room for upstream response time before the next one-minute poll.
 if(id==='ukraine')return aggregate('backbone:ukraine:2',45,async()=>{
   const data=await upstream<RttMap>('https://rtt.retn.net/api/map/rtt',{},8000,1000000);
   const lines=retnLines(data);
   if(!lines.length)throw new Error('No Ukrainian routes');
   return {checked:Date.now(),lines};
 });
 if(id==='world')return aggregate('backbone:world:1',300,async()=>{
   const root='https://weathermap.ovhcloud.com/api/';
   const [data,latency]=await Promise.all([upstream<Snapshot>(root+'snapshot',{},9000,6000000),upstream<Latency>(root+'latency',{},7000,2000000).catch(()=>null)]);
   const lines=metroLines(data,latency);
   if(!lines.length||!Number.isFinite(Date.parse(data.generatedAt)))throw new Error('No topology');
   return {checked:Date.now(),lines,generated:data.generatedAt};
 });
 const line=geantLines.find(item=>item.id===id);
 if(!line)throw new ApiFailure(400,'Невідома лінія');
 return aggregate('backbone:geant:1:'+line.id,300,async()=>{
   const values=await Promise.all(['availability','capacity','utilisation','utilisation_gbps'].map(mode=>
     upstreamText('https://backbone-map.geant.org/map/status/'+mode+'/'+encodeURIComponent(line.id),{},6000,256)
       .then(s=>s.trim()).catch(()=>'')));
   const row=decodeGeant(line,values);
   if(row.state==='unknown'&&row.capacity===null&&!row.load&&!row.peak)throw new Error('No telemetry');
   return {checked:Date.now(),lines:[row]};
 });
}
