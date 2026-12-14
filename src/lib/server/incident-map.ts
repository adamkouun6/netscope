import { cached, saveCache, upstream } from './base';
import { day } from '../outage-data';
import { intersect, radarShares, regionId, type Layer, type MapReport, type SignalRow } from '../incident-map';

const pending = new Map<Layer,Promise<MapReport>>();
type Ioda = {location:string;location_name:string;start:number;duration:number;datasource:string};
async function load(layer:Layer):Promise<MapReport> {
  const at=Date.now();
  const report:MapReport={at,status:'ready',partial:false,events:[],shares:{}};
  try {
    if(layer==='attacks') {
      const token=process.env.CLOUDFLARE_RADAR_TOKEN;
      if(!token) return {...report,status:'unconfigured'};
      const raw=await upstream<{success:boolean;result:{top_0:{targetCountryAlpha2:string;value:string}[]}}>(
        'https://api.cloudflare.com/client/v4/radar/attacks/layer7/top/locations/target?dateRange=7d&limit=20',
        {headers:{Authorization:'Bearer '+token}},8000);
      if(!raw.success||!Array.isArray(raw.result.top_0)) throw Error();
      report.shares=radarShares(raw.result.top_0);
    } else {
      const local=layer==='ukraine';
      const query=new URLSearchParams({entityType:local?'region':'country',from:String(Math.floor((at-7*day)/1000)),until:String(Math.floor(at/1000)),limit:'500'});
      if(local) query.set('relatedTo','country/UA');
      const raw=await upstream<{error:unknown;data:Ioda[]}>('https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events?'+query,{},18000);
      if(raw.error||!Array.isArray(raw.data)) throw Error();
      report.partial=raw.data.length>=500;
      const events:SignalRow[]=[];
      for(const e of raw.data) {
        if(!(local?/^region\/\d+$/:/^country\/[A-Z]{2}$/).test(e.location)||!Number.isFinite(e.start)||!Number.isFinite(e.duration)||e.duration<0||typeof e.location_name!=='string'||typeof e.datasource!=='string'){
          report.partial=true;continue;
        }
        const id=local?regionId(e.location_name):e.location.slice(8);
        events.push({id:id??e.location,label:e.location_name,start:e.start*1000,end:(e.start+e.duration)*1000,
          source:e.datasource.toUpperCase(),link:'https://ioda.inetintel.cc.gatech.edu/'+e.location});
      }
      report.events=intersect(events,at,7).sort((a,b)=>b.start-a.start);
    }
    return report;
  } catch {return {...report,status:'unavailable'};}
}

export async function incidentMap(layer:Layer) {
  const key='map-v1-'+layer;
  const hit=await cached<MapReport>(key);
  if(hit) return hit;
  const running=pending.get(layer);
  if(running) return running;
  const task=load(layer).then(async report=>{
    if(report.status==='ready') {
      await saveCache(key+'-previous',report,1800);
    } else if(report.status==='unavailable') {
      const previous=await cached<MapReport>(key+'-previous');
      if(previous) report={...previous,stale:true};
    }
    await saveCache(key,report,report.status==='ready'&&!report.stale?120:25);
    return report;
  }).finally(()=>pending.delete(layer));
  pending.set(layer,task);
  return task;
}

