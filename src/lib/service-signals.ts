// DNS and OONI use the original domain. Only the geographic monitor
// uses these verified landing pages, never a runtime Location header.
export const catalog:Record<string,{host:string;down?:string;zbiy?:string;geoHost?:string;geoPath?:string}>={
 'Дія':{host:'diia.gov.ua',zbiy:'diia'},
 monobank:{host:'monobank.ua',down:'monobank',zbiy:'monobank'},
 'Приват24':{host:'privat24.ua',geoHost:'next.privat24.ua',down:'privat24',zbiy:'privat24'},
 'Київстар':{host:'kyivstar.ua',down:'kyivstar',zbiy:'kyivstar'},
 'Vodafone Україна':{host:'vodafone.ua',geoHost:'www.vodafone.ua',down:'vodafone'},
 lifecell:{host:'lifecell.ua',geoHost:'www.lifecell.ua',geoPath:'/uk/',down:'lifecell',zbiy:'lifecell'},
 'Нова пошта':{host:'novaposhta.ua',down:'nova-poshta',zbiy:'nova-poshta'},
 'Укрпошта':{host:'ukrposhta.ua',geoHost:'www.ukrposhta.ua',geoPath:'/ua',down:'ukrposhta',zbiy:'ukrposhta'},
 Telegram:{host:'telegram.org'},YouTube:{host:'youtube.com',geoHost:'www.youtube.com'},
 Instagram:{host:'instagram.com',geoHost:'www.instagram.com'},
 Steam:{host:'steampowered.com',geoHost:'store.steampowered.com'},
 Discord:{host:'discord.com'},Zoom:{host:'zoom.us',geoHost:'www.zoom.com'}
};
export const sources={down:'https://www.down.com.ua/status/',zbiy:'https://zbiy.app/zvit/'};
export type ProbeSummary={cc:string;ok:number;total:number;anomalies:number;failed:number};
export type Signals={
 at:number;
 issues?:Record<string,import('./app-health').Issues>;
 reports:{name:string;source:keyof typeof sources;count:number|null;hourly?:number[]}[];
 since:string;
 probes:Record<string,ProbeSummary[]>|null;
};
export function kyivDate(at:number){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Kyiv',dateStyle:'short'}).format(at);
}
