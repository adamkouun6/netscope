import type {MetadataRoute} from 'next';
export const dynamic='force-static';
export default function manifest():MetadataRoute.Manifest{
 return {
  name:'NetScope — мережева діагностика',
  short_name:'NetScope',
  description:'Перевірка публічної IP-адреси, DNS, швидкості та стану мережі.',
  lang:'uk',
  start_url:'/',
  scope:'/',
  display:'standalone',
  background_color:'#f7f7f8',
  theme_color:'#0a7a45',
  categories:['utilities','productivity'],
  icons:[
   {src:'/icon/192',sizes:'192x192',type:'image/png'},
   {src:'/icon/512',sizes:'512x512',type:'image/png'},
   {src:'/icon/512',sizes:'512x512',type:'image/png',purpose:'maskable'}
  ]
 };
}
