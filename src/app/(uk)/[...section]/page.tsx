import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {notFound} from 'next/navigation';
import {BreadcrumbLd} from '@/components/breadcrumb-ld';
import {Dashboard} from '@/components/dashboard';
import {pages,pathFor,routeKey,metadataFor} from '@/lib/site';
import type {Dataset} from '@/lib/analytics';
export const dynamicParams=false;
export function generateStaticParams(){
 return Object.keys(pages).filter(k=>k!=='overview').map(k=>({section:pathFor(k).slice(1).split('/')}));
}
type Props={params:Promise<{section:string[]}>};
async function getKey({params}:Props){
 const key=routeKey('/'+(await params).section.join('/'));
 if(!key)notFound();
 return key;
}
async function loadSpeedSnapshot():Promise<Dataset|null>{
 try{
  const raw=await readFile(path.join(process.cwd(),'public','analytics','speed.json'),'utf8');
  return JSON.parse(raw) as Dataset;
 }catch{return null;}
}
export async function generateMetadata(props:Props){return metadataFor(await getKey(props))}
export default async function ToolPage(props:Props){
 const initial=await getKey(props);
 const crumb=<BreadcrumbLd path={pathFor(initial)} name={pages[initial][0]} en={false}/>;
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
