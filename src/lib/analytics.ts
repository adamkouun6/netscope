export type Metric = [number, number, number, number];
export type Mode = 'fixed'|'mobile';
export type Sample = {id:string;name:string;history?:Record<string,[Metric|null,Metric|null]>;fixed:Metric|null;mobile:Metric|null};
export type Dataset = Record<'areas'|'cities'|'world',Sample[]> & {period:string};
export const minimumTests=100;

export function ranking(samples:Sample[],mode:Mode,index:number) {
  let rank=0;
  return samples.map(s=>({...s,values:s[mode],eligible:(s[mode]?.[0]??0)>=minimumTests}))
    .sort((a,b)=>Number(b.eligible)-Number(a.eligible)||
      (a.eligible?(a.values![index]-b.values![index])*(index===3?1:-1):0)||
      a.name.localeCompare(b.name,'uk'))
    .map((s,i,sorted)=>{
      if(s.eligible && (!i || s.values![index]!==sorted[i-1].values![index])) rank=i+1;
      return {...s,rank:s.eligible?rank:null};
    });
}
export function matchText(text:string,search:string){
  return text.toLocaleLowerCase('uk').includes(search.trim().toLocaleLowerCase('uk'));
}

