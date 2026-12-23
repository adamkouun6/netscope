'use client';
import {useTranslator,locale} from './language';
import {useState} from 'react';
import type {Mode} from '@/lib/analytics';
type Provider=[string,number,number,number];
export type Place={links?:Partial<Record<Mode,string>>;path:string;area:boolean;name:string;period:string;fixed:Provider[];mobile:Provider[]};
const fmt=(v:number)=>v.toLocaleString(locale());
export function Providers({places}:{places:Place[]}){
  const tr=useTranslator();
 const [path,pick]=useState('');
 const [mode,change]=useState<Mode>('mobile');
 const [sort,by]=useState<1|2|3>(1);
 const place=places.find(v=>v.path===path)!;
 const rows=place[mode].slice().sort((a,b)=>(a[sort]-b[sort])*(sort===3?1:-1));
 const max=Math.max(1,...rows.map(r=>r[sort]));
 const end=new Date(place.period+'-01T00:00Z');
 const date=(offset:number)=>new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+offset,1)).toLocaleDateString(locale(),{year:'numeric',month:'short',timeZone:'UTC'});
 return <>
 <div className="stats-controls">
 <select value={path} aria-label={tr("Територія провайдерів")} onChange={e=>pick(e.target.value)}>
 <option value="">{tr("Україна")}</option>
 {[true,false].map(area=><optgroup key={String(area)} label={tr(area?'Області':'Міста')}>{places.filter(p=>p.path&&p.area===area).sort((a,b)=>a.name.localeCompare(b.name,'uk')).map(p=><option value={p.path} key={p.path}>{tr(p.name)}{area&&locale()==='uk-UA'?' область':''}</option>)}</optgroup>)}
 </select>
 <div className="segment">{(['mobile','fixed'] as const).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>change(m)}>{tr(m==='mobile'?'Мобільний':'Фіксований')}</button>)}</div>
 </div>
 <p className="muted">{tr("Середні за 12 місяців ·")} {tr(date(-11))} – {tr(date(0)).replace(/\.$/,'')}{tr(". Міста й області показано окремо за назвами SpeedGeo.")}</p>
 {rows.length?<><div className="table-wrap"><table><thead><tr><th>№</th><th>{tr("Провайдер")}</th>{([1,2,3] as const).map(i=><th key={i}><button aria-pressed={i===sort} onClick={()=>by(i)}>{tr(['','↓ Мбіт/с','↑ Мбіт/с','Пінг, мс'][i])} {tr(i===sort?(i===3?'↑':'↓'):'↕')}</button></th>)}</tr></thead>
 <tbody>{rows.map((r,i)=><tr key={r[0]}><td>{tr(i+1)}</td><td>{tr(r[0])}</td>{r.slice(1).map((v,j)=><td key={j}>{fmt(Number(v))}</td>)}</tr>)}</tbody></table></div>
 <div className="bench">{rows.map(r=><div key={r[0]}><b>{tr(r[0])}</b><span>{fmt(r[sort])} {tr(sort===3?'мс':'Мбіт/с')}</span><i style={{width:100*r[sort]/max+'%'}}/></div>)}</div></>:<p>{tr("Для цієї території немає результатів у вибраному типі мережі.")} <button className="button" onClick={()=>pick('')}>{tr("Вся Україна")}</button></p>}
 <a href={place.links?.[mode]??'https://www.speedgeo.net/statistics/ukraine'+path} target="_blank" rel="noreferrer">SpeedGeo · {tr(place.name)}</a>
 <p className="muted">{tr("Наведено доступних у джерелі провайдерів. Показники SpeedGeo та квартальні дані Ookla отримано за різними методиками.")}</p>
 </>
}


