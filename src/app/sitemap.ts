import {statSync} from 'node:fs';
import nodePath from 'node:path';
import type {MetadataRoute} from 'next';
import {alternates,pages,pathFor} from '@/lib/site';

// Rebuilt hourly so lastmod follows the analytics files the server refreshes at runtime.
export const revalidate=3600;

/** Last change of the analytics file behind a stats page; other pages carry no lastmod rather than a made-up one. */
function modified(key:string){
 if(!key.startsWith('analytics/'))return undefined;
 const topic=key.split('/')[1];
 const file=['ukraine','global','compare'].includes(topic)?'speed':topic;
 try{return statSync(nodePath.join(process.env.ANALYTICS_DIR||nodePath.join(process.cwd(),'public','analytics'),file+'.json')).mtime}
 catch{return undefined}
}

export default function sitemap():MetadataRoute.Sitemap{
 const keys=Object.keys(pages).filter(key=>!['tools/ports','tools/ping'].includes(key));
 return [...keys.map(key=>[pathFor(key),modified(key)] as const),...['/about','/guide','/privacy','/terms','/blocklists'].map(path=>[path,undefined] as const)]
  .flatMap(([path,lastModified])=>[false,true].map(en=>{const a=alternates(path,en);return {url:a.canonical,...(lastModified&&{lastModified}),alternates:{languages:a.languages}}}));
}
