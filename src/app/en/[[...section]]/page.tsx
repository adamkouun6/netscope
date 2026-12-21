import {readFile} from 'node:fs/promises';
import nodePath from 'node:path';
import {notFound} from 'next/navigation';
import {BreadcrumbLd} from '@/components/breadcrumb-ld';
import {Dashboard} from '@/components/dashboard';
import {EarlyIdentity} from '@/components/early-identity';
import {Handbook} from '@/components/handbook';
import {metadataFor,pageMetadata,pages,pathFor,routeKey} from '@/lib/site';
import type {Dataset} from '@/lib/analytics';
import en from '@/components/en.json';

const manual:Record<string,string[]>={
 '/about':['About us','Who builds NetScope and how our network tests work.'],
 '/guide':['Network guide','Understand internet speed, latency, DNS and connection problems.']
};
export const dynamicParams=false;
export function generateStaticParams(){
 return [...Object.keys(pages).map(pathFor),...Object.keys(manual)].map(path=>({section:path.split('/').filter(Boolean)}))
}
type Props={params:Promise<{section?:string[]}>};
async function loadSpeedSnapshot():Promise<Dataset|null>{
 try{
  const raw=await readFile(nodePath.join(process.cwd(),'public','analytics','speed.json'),'utf8');
  return JSON.parse(raw) as Dataset;
 }catch{return null;}
}
export async function generateMetadata({params}:Props){
 const path='/'+((await params).section||[]).join('/');
 const key=routeKey(path);
 const [name,description]=key?pages[key].map(t=>(en as Record<string,string>)[t]??t):manual[path]??notFound();
 return pageMetadata(path,name,description,true,key?metadataFor(key).robots:undefined);
}
export default async function EnglishPage({params}:Props){
 const path='/'+((await params).section||[]).join('/');
 if(manual[path])return <><BreadcrumbLd path={path} name={manual[path][0]} en/><Handbook about={path==='/about'}/></>;
 const initial=routeKey(path)??notFound();
 if(initial==='overview')return <><EarlyIdentity/><Dashboard initial={initial}/></>;
 const crumb=<BreadcrumbLd path={path} name={(en as Record<string,string>)[pages[initial][0]]??pages[initial][0]} en/>;
 if(!initial.startsWith('analytics/'))return <>{crumb}<Dashboard initial={initial}/></>;
 const topic=initial.split('/')[1];
 const dataset=['ukraine','global','compare'].includes(topic)?'speed':topic;
 const initialSpeedData=topic==='ukraine'||topic==='global'?await loadSpeedSnapshot():null;
 return <>
   {!initialSpeedData&&<link rel="preload" as="fetch" href={'/analytics/'+dataset+'.json'} crossOrigin="anonymous"/>}
   {['speed','providers'].includes(dataset)&&<link rel="preload" as="fetch" href="/analytics/status.json" crossOrigin="anonymous"/>}
   {crumb}
   <Dashboard initial={initial} initialSpeedData={initialSpeedData}/>
 </>;
}
