import {origin,pages,pathFor} from '@/lib/site';
export default function sitemap(){
 return [...Object.keys(pages).filter(key=>!['tools/ports','tools/ping'].includes(key)).map(pathFor),'/about','/guide','/privacy','/terms'].map(path=>({url:origin+path}));
}
