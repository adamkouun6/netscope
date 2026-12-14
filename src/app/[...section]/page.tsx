import {notFound} from 'next/navigation';
import {Dashboard} from '@/components/dashboard';
import {pages,pathFor,routeKey,metadataFor} from '@/lib/site';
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
export async function generateMetadata(props:Props){return metadataFor(await getKey(props))}
export default async function ToolPage(props:Props){
 const initial=await getKey(props);
 if(!initial.startsWith('analytics/'))return <Dashboard initial={initial}/>;
 const topic=initial.split('/')[1];
 const dataset=['ukraine','global','compare'].includes(topic)?'speed':topic;
 return <>
   <link rel="preload" as="fetch" href={'/analytics/'+dataset+'.json'} crossOrigin="anonymous"/>
   {['speed','providers'].includes(dataset)&&<link rel="preload" as="fetch" href="/analytics/status.json" crossOrigin="anonymous"/>}
   <Dashboard initial={initial}/>
 </>;
}
