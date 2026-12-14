import {day} from './outage-data';

export type Layer = 'ukraine'|'world'|'attacks';
export type SignalRow = {id:string; label:string; start:number; end:number; source:string; link:string};
export type MapReport = {
  at:number; status:'ready'|'unconfigured'|'unavailable'; partial:boolean; stale?:boolean;
  events:SignalRow[]; shares:Record<string,number>;
};
const areas:Record<string,string>={
  vinnytsya:'05',vinnytsia:'05',volyn:'07',luhansk:'09',dnipropetrovsk:'12',donetsk:'14',
  zhytomyr:'18',transcarpathia:'21',zakarpattia:'21',zaporizhzhya:'23',zaporizhia:'23',zaporizhzhia:'23',
  ivanofrankivsk:'26',kiev:'32',kyiv:'32',kievcity:'30',kyivcity:'30',kirovohrad:'35',sevastopol:'40',
  crimea:'43',autonomousrepublicofcrimea:'43',lviv:'46',mykolayiv:'48',mykolaiv:'48',odessa:'51',odesa:'51',
  poltava:'53',rivne:'56',sumy:'59',ternopil:'61',kharkiv:'63',kherson:'65',khmelnytskyy:'68',
  khmelnytskyi:'68',cherkasy:'71',chernihiv:'74',chernivtsi:'77'
};
export function regionId(name:string) {
  const code=areas[name.toLowerCase().replace(/[^a-z]/g,'').replace(/oblast$/,'')];
  return code?'UA-'+code:null;
}
export function intersect(events:SignalRow[],now:number,days:number) {
  return events.filter(e=>e.start<=now && e.end>=now-days*day);
}
export function radarShares(rows:{targetCountryAlpha2:string;value:string}[]) {
  const shares:Record<string,number>={};
  for(const row of rows) {
    const n=Number(row.value);
    if(!/^[A-Z]{2}$/.test(row.targetCountryAlpha2)||!String(row.value??'').trim()||!Number.isFinite(n)||n<0||n>100) continue;
    shares[row.targetCountryAlpha2]=n;
  }
  if(rows.length && !Object.keys(shares).length) throw Error('Unknown Radar format');
  return shares;
}

