import { reportCache } from './report-cache';
import { upstream } from './base';
import { day,type OutageReport,type EventRow,type Feed } from '../outage-data';

const sources = [
  ['Україна · IODA','https://ioda.inetintel.cc.gatech.edu'],
  ['Cloudflare','https://www.cloudflarestatus.com'],
  ['GitHub','https://www.githubstatus.com']
] as const;
const states:Record<string,string> = {resolved:'Вирішено',monitoring:'Спостереження',identified:'Причину знайдено',investigating:'Триває перевірка',postmortem:'Розбір'};
async function feed([name,base]:typeof sources[number], now:number):Promise<Feed> {
  const from=(Math.floor(now/day)-6)*day;
  try {
    let events:EventRow[];
    if(name===sources[0][0]) {
      const url='https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events?entityType=country&entityCode=UA&limit=100&from='+from/1000+'&until='+Math.floor(now/1000);
      const raw=await upstream<{error:unknown;data:{location:string;start:number;duration:number;datasource:string}[]}>(url,{},18000);
      if(raw.error || !Array.isArray(raw.data)) throw Error();
      events=raw.data.filter(e=>e.location==='country/UA').map(e=>({
        title:'Мережевий сигнал · '+e.datasource.toUpperCase(), at:e.start*1000,
        state:e.duration>0?Math.round(e.duration/60)+' хв':'Тривалість невідома', url:base+'/country/UA'
      }));
    } else {
      const raw=await upstream<{incidents:{id:string;name:string;status:string;created_at:string}[]}>(base+'/api/v2/incidents.json',{},7000,2000000);
      events=raw.incidents.map(e=>({title:e.name, at:Date.parse(e.created_at), state:states[e.status] ?? e.status, url:base+'/incidents/'+encodeURIComponent(e.id)}));
    }
    if(events.some(e=>!Number.isFinite(e.at)||typeof e.title!=='string'||typeof e.state!=='string')) throw Error();
    return {name,available:true,events:events.filter(e=>e.at>=from && e.at<=now)};
  } catch {return {name,available:false,events:[]};}
}
export const outages=reportCache<OutageReport>('outage-feeds-ua-v1',async at=>({
  at,
  feeds:await Promise.all(sources.map(s=>feed(s,at)))
}));
