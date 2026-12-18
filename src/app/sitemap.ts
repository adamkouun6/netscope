import {alternates,pages,pathFor} from '@/lib/site';
export default function sitemap(){
 return [...Object.keys(pages).filter(key=>!['tools/ports','tools/ping'].includes(key)).map(pathFor),'/about','/guide','/privacy','/terms','/blocklists'].flatMap(path=>[false,true].map(en=>{const a=alternates(path,en);return {url:a.canonical,alternates:{languages:a.languages}}}));
}
