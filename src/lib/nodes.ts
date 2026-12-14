const own={
  ua_kyiv: process.env.NEXT_PUBLIC_NODE_KYIV,
  ua_dnipro: process.env.NEXT_PUBLIC_NODE_DNIPRO,
  ua_lviv: process.env.NEXT_PUBLIC_NODE_LVIV,
  ua_odesa: process.env.NEXT_PUBLIC_NODE_ODESA,
};
export function nodeCity(id:string){
  return Object.hasOwn(own,id)?id.slice(3):null;
}
const custom={
  ...own,
  dnipro:process.env.NEXT_PUBLIC_SPEED_DNIPRO,
  lviv:process.env.NEXT_PUBLIC_SPEED_LVIV,
  odesa:process.env.NEXT_PUBLIC_SPEED_ODESA,
  warsaw:process.env.NEXT_PUBLIC_SPEED_WARSAW,
};
function backend(id:string){
  if(!Object.hasOwn(custom,id))return null;
  try{
    const u=new URL(custom[id as keyof typeof custom]??'');
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)return null;
    if(nodeCity(id)&&u.pathname!=='/')return null;
    return u.href.endsWith('/')?u.href:u.href+'/';
  }catch{return null}
}
export const nodes = {
  ua_kyiv:'Київ · NetScope',ua_dnipro:'Дніпро · NetScope',
  ua_lviv:'Львів · NetScope',ua_odesa:'Одеса · NetScope',
  dnipro:'Дніпро',lviv:'Львів',odesa:'Одеса',warsaw:'Варшава',
  local: 'До NetScope',
  kyiv: 'Київ · Hosting Ukraine',
  hosting: 'Hosting.in.ua',
  cloud: 'Інтернет · Cloudflare',
  fra: 'Франкфурт',
  ams: 'Амстердам',
  lon: 'Лондон',
};
export type NodeId = keyof typeof nodes;
export const ids = Object.keys(nodes).filter(id=>!Object.hasOwn(custom,id)||backend(id)) as NodeId[];

export function endpoints(id: NodeId) {
  if (id === 'local') return null;
  if (id==='kyiv') {
    const url='https://speed.org.ua/?t=';
    return {name:nodes[id],echo:url+'p',down:url+'d',up:url+'u'};
  }
  if(id==='hosting'){
    const base='https://speedtest.hosting.in.ua/';
    return {name:nodes[id],echo:base+'empty.php?cors=true',down:base+'garbage.php?cors=true&ckSize=4',up:base+'empty.php?cors=true'};
  }
  if (id === 'cloud') {
    const base = 'https://speed.cloudflare.com/';
    return { name: 'Cloudflare', echo: base + '__down?bytes=0', down: base + '__down?bytes=4194304', up: base + '__up' };
  }
  if(Object.hasOwn(custom,id)&&!backend(id))throw new Error('Server not configured');
  if(nodeCity(id)){
    const url=backend(id)!;
    return {name:nodes[id],echo:url+'ping',down:url+'download?bytes=4194304',up:url+'upload'};
  }
  const base = backend(id)??'https://' + id + '.speedtest.clouvider.net/backend/';
  const echo = base + 'empty.php?cors=true';
  return { name: backend(id)?nodes[id]:nodes[id] + ' · Clouvider', echo, up: echo, down: base + 'garbage.php?cors=true&ckSize=4' };
}
