import { Dashboard } from '@/components/dashboard';

import {metadataFor} from '@/lib/site';
export const metadata=metadataFor('overview');
export default function Home() {
  const website={'@context':'https://schema.org','@type':'WebSite',name:'NetScope',url:'https://netscope.org.uk/',inLanguage:['uk','en']};
  return <><script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(website)}}/><Dashboard /></>;
}
