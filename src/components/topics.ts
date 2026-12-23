import {Activity,Radar,ShieldCheck,Calculator,Cpu,ChartNoAxesCombined,Globe2,Network,Mail,Server,Layers3,Database,Trophy,MapPinned,Gauge,Radio} from 'lucide-react';

export const menu=[
  ['ukraine','Швидкість в Україні',MapPinned],
  ['compare','Моя швидкість',Gauge],
  ['providers','Провайдери України',Radio],
  ['global','Світовий рейтинг',Trophy],
  ['atlas','Атлас інтернету',Globe2],
  ['asn','ASN України',Network],
  ['zones','Доменні зони',Database],
  ['content_management','Популярність CMS',Layers3],
  ['email_server','Топ-100 поштових сервісів',Mail],
  ['dns_server','Топ-100 DNS-провайдерів',Server],
  ['web_hosting','Топ-100 хостингів',ChartNoAxesCombined],
] as const;
export type Topic=typeof menu[number][0];

export const modes = [
  { id: 'ports', label: 'Сканер портів', icon: Radar },
  { id: 'ping', label: 'Ping і Traceroute', icon: Activity },
  { id: 'dns', label: 'DNS і Пропагація', icon: Globe2 },
  { id: 'privacy', label: 'Приватність (WebRTC / DNS)', icon: ShieldCheck },
] as const;

export type ToolMode = typeof modes[number]['id'];
export type ToolFeatures = { diagnostics: boolean; internetdb: boolean };
/** Hides tools that this server cannot run. */
export const toolAvailable = (id: string, features: ToolFeatures) =>
  id === 'ping' ? features.diagnostics : id === 'ports' ? features.diagnostics || features.internetdb : true;

export const calculators=[
  {id:'subnet',label:'Підмережі та IP',icon:Calculator},
  {id:'mac',label:'Виробник за MAC',icon:Cpu},
  {id:'reference',label:'Довідник портів',icon:Network},
] as const;
export type CalculatorId=typeof calculators[number]['id'];
