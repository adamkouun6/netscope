import fs from 'node:fs';
import {join} from 'node:path';
export function merge(dataset,root,suffix,quarter){
  const values=['fixed','mobile'].map(m=>JSON.parse(fs.readFileSync(join(root,m+suffix+'-ready.json'))));
  const groups=['areas','cities','world'];
  for (const [i,v] of values.entries()){
    const total=dataset.areas.reduce((s,a)=>s+(v[a.id]?.[0]??0),0);
    if(total<10000||total!==v.UA?.[0]||Object.keys(v).length<150)throw Error('Invalid coverage '+i);
    for(const stats of Object.values(v))if(!Array.isArray(stats)||stats.length!==4||stats.some(n=>!Number.isFinite(n)||n<0))throw Error('Invalid sample');
  }
  for (const group of groups) for(const r of dataset[group]){
    r.history??={};
    r.history[dataset.period??'2026-Q3']=[r.fixed,r.mobile];
    r.history[quarter]=values.map(v=>v[r.id]??null);
    if(quarter>(dataset.period??'2026-Q3'))[r.fixed,r.mobile]=r.history[quarter];
  }
  dataset.period=[dataset.period??'2026-Q3',quarter].sort().pop();
  return dataset;
}
