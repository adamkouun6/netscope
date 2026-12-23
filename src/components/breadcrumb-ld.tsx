import {localized,origin} from '@/lib/site';

/** BreadcrumbList for an inner page: NetScope home, then the page itself (there are no section index pages in between). */
export function BreadcrumbLd({path,name,en}:{path:string;name:string;en:boolean}){
 const items=[['NetScope',origin+localized('/',en)],[name,origin+localized(path,en)]];
 const ld={'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:items.map(([label,item],k)=>({'@type':'ListItem',position:k+1,name:label,item}))};
 return <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(ld).replace(/</g,'\\u003c')}}/>;
}
