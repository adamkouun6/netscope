import { community, type CommunityName, type ServiceEvent, type ServiceFeed, inWindow } from '../service-data';
import centers from '../centers.json';
import { cached, saveCache, upstreamText } from './base';

const problemLabels:Record<string,string>={
  down:'Сервіс не працює',slow:'Повільна або нестабільна робота',login:'Не вдається увійти',
  servers:'Проблема зі з’єднанням',messages:'Повідомлення',stream:'Трансляції',play:'Відтворення',
  videos:'Відео',feed:'Стрічка',app:'Застосунок',website:'Вебсайт',other:'Інша проблема',
};
type Pair<T>=[number,T];
type Report={
  id:Pair<string>;kind:Pair<string>;at:Pair<number>;serviceId:Pair<string>;
  geo?:Pair<{countryCode?:Pair<string>}>;problem?:Pair<{id?:Pair<string>;title?:Pair<string>}>;
};

// Read only the published report list. Never run scripts from the external page.
export function parseCommunity(html:string,name:CommunityName,at:number):ServiceEvent[] {
  const tag=html.match(/<astro-island\b[^>]*\bcomponent-url="\/_astro\/buzz-feed\.[^"]+"[^>]*>/)?.[0];
  const raw=tag?.match(/\sprops="([^"]+)"/)?.[1];
  if(!raw) throw Error('Missing public reports');
  const data=JSON.parse(raw.replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&amp;','&')) as {
    serviceId:Pair<string>;seed:Pair<Pair<Report>[]>
  };
  const slug=community[name];
  if(data.serviceId?.[1]!==slug||!Array.isArray(data.seed?.[1])) throw Error('Invalid feed');
  const events:ServiceEvent[]=[];
  const seen=new Set<string>();
  let recognized=0;
  for(const pair of data.seed[1]) {
    const r=pair?.[1];
    if(r?.kind?.[1]!=='report'||r.serviceId?.[1]!==slug) continue;
    const start=r.at?.[1], id=r.id?.[1];
    if(!Number.isSafeInteger(start)||start<1e12||start>at||!id||seen.has(id)) continue;
    recognized++;
    seen.add(id);
    const code=r.geo?.[1]?.countryCode?.[1]?.toUpperCase();
    const areas=code&&Object.hasOwn(centers,code)?[code]:[];
    const problem=r.problem?.[1]?.id?.[1]??'';
    const title=Object.hasOwn(problemLabels,problem)?problemLabels[problem]:r.problem?.[1]?.title?.[1]?.slice(0,80)||'Повідомлення про проблему';
    const event:ServiceEvent={title,start,end:start,areas,details:[],community:true,
      state:'Скарга · Outage.Report',url:'https://outage.report/'+slug};
    if(inWindow(event,at,30)) events.push(event);
  }
  if(data.seed[1].length&&!recognized) throw Error('Unrecognized reports');
  return events;
}
export async function communityFeed(name:CommunityName,at:number):Promise<ServiceFeed> {
  const key='public-reports-v1-'+community[name];
  const hit=await cached<ServiceFeed>(key);
  if(hit)return hit;
  try {
    const html=await upstreamText('https://outage.report/'+community[name],{},8500,700000);
    const feed={name,available:true,events:parseCommunity(html,name,at)};
    await saveCache(key,feed,300);
    return feed;
  } catch {return {name,available:false,events:[]};}
}
