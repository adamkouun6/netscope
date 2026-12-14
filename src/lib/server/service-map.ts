import { communityFeed } from './community-feed';
import { communityNames } from '../service-data';
import { providers,type Provider,type ServiceFeed,type ServiceReport,type ServiceEvent,inWindow } from '../service-data';
import { reportCache } from './report-cache';
import { upstream } from './base';

const english=new Intl.DisplayNames('en',{type:'region'});
const codes=new Map<string,string>();
for(let a=65;a<=90;a++) for(let b=65;b<=90;b++){
  const id=String.fromCharCode(a,b);
  const n=english.of(id);
  if(n && n!==id && new Intl.Locale('en-'+id).region===id) codes.set(n.toLowerCase(),id);
}
const regions:Record<string,string>={
  AMS:'NL',NYC:'US',SFO:'US',ATL:'US',LON:'GB',FRA:'DE',TOR:'CA',SGP:'SG',BLR:'IN',SYD:'AU',
  'europe-west2':'GB','europe-west1':'BE','europe-west3':'DE','europe-west4':'NL','europe-west9':'FR',
  'us-central1':'US','us-west1':'US','us-east1':'US','asia-northeast1':'JP','asia-south1':'IN'
};
export function countriesFor(name:Provider,parts:string[],title:string) {
  const countries=new Set<string>();
  for(const p of parts) {
    const country=p.match(/,\s*([^,]+?)\s*-\s*\([A-Z]{3}\)$/)?.[1];
    if(country) {
      const id=codes.get(country.toLowerCase());
      if(id) countries.add(id);
    }
    if(name==='DigitalOcean') {
      const code=p.match(/^([A-Z]{3})\d+$/)?.[1];
      if(code && Object.hasOwn(regions,code)) countries.add(regions[code]);
    }
    if(name==='Google Cloud' && Object.hasOwn(regions,p)) countries.add(regions[p]);
  }
  const suffix=title.match(/\b(?:in|across|within) (?:the )?([^,]+?)\.?$/i)?.[1];
  if(suffix){
    const id=codes.get(suffix.toLowerCase());
    if(id) countries.add(id);
  }
  return [...countries];
}
type Item={id:string;name:string;status:string;created_at:string;started_at?:string;resolved_at?:string;
  components?:{name:string}[];external_desc:string;begin:string;end?:string;
  currently_affected_locations?:{id:string}[];previously_affected_locations?:{id:string}[]};
const states:Record<string,string>={investigating:'Перевіряють',identified:'Причину знайдено',monitoring:'Спостерігають',resolved:'Вирішено',postmortem:'Розбір'};
async function fetchService(name:Provider,at:number):Promise<ServiceFeed>{
  const base='https://'+providers[name];
  const google=name==='Google Cloud';
  try {
    const raw=await upstream<Item[]|{incidents:Item[]}>(base+(google?'/incidents.json':'/api/v2/incidents.json'),{},8500,2500000);
    const rows=Array.isArray(raw)?raw:raw.incidents;
    const events:ServiceEvent[]=[];
    for(const row of rows) {
      const title=google?row.external_desc:row.name;
      const start=Date.parse(google?row.begin:row.started_at||row.created_at);
      const ended=google?row.end:row.resolved_at;
      const end=ended?Date.parse(ended):null;
      if(!row.id||typeof title!=='string'||!Number.isFinite(start)||(end!==null&&!Number.isFinite(end))) throw Error();
      const status=google?(end?'resolved':'investigating'):row.status;
      const closed=end!==null||status==='resolved'||status==='postmortem';
      const details=google?[...(row.currently_affected_locations??[]),...(row.previously_affected_locations??[])].map(c=>c.id):(row.components??[]).map(c=>c.name);
      const event={title:title.slice(0,300),start,end:closed?end??start:null,state:states[status]??'Статус уточнюється',
        url:base+'/incidents/'+encodeURIComponent(row.id),areas:countriesFor(name,details,title),details:[...new Set(details)].slice(0,10)};
      if(inWindow(event,at,30)) events.push(event);
    }
    return {name,available:true,events};
  } catch {return {name,available:false,events:[]};}
}
export const serviceMap=reportCache<ServiceReport>('service-map-v2',async at=>({
  at,
  feeds:await Promise.all([
    ...(Object.keys(providers) as Provider[]).map(n=>fetchService(n,at)),
    ...communityNames.map(n=>communityFeed(n,at)),
  ])
}));
