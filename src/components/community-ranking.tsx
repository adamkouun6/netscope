'use client';
import {useState,useEffect} from 'react';
import {api} from '@/lib/client';
import {useTranslator} from './language';
import {Busy} from './ui';
type Row={asn:number;name:string;city:string;mobile:boolean;count:number;download:number;upload:number};
export function CommunityRanking(){
 const tr=useTranslator();
 const [rows,set]=useState<Row[]>();
 const [error,fail]=useState(false);
 const [query,search]=useState('');
 useEffect(()=>{
   const ac=new AbortController();
   const load=()=>api<{rows:Row[]}>('speed-community',{signal:AbortSignal.any([ac.signal,AbortSignal.timeout(10000)])}).then(r=>{set(r.rows);fail(false)}).catch(()=>fail(true));
   void load();
   const timer=setInterval(load,60000);
   return ()=>{ac.abort();clearInterval(timer)};
 },[]);
 return <section className="speed-insights"><h3>{tr('Рейтинг спільноти NetScope')}</h3>
 <p className="muted">{tr('Медіани за 30 днів. Від 10 добровільних тестів на місто, ASN і тип мережі. Результати надсилають користувачі.')}</p>
 {error?<p>{tr('Джерело недоступне')}</p>:!rows?<Busy/>:!rows.length?<p>{tr('Недостатньо тестів')}</p>:<>
 <input value={query} onChange={e=>search(e.target.value)} placeholder={tr('Пошук у таблиці')}/>
 <div className="table-wrap"><table><thead><tr>{['Місто','Провайдер','Тип','Тестів','↓ Мбіт/с','↑ Мбіт/с'].map(x=><th key={x}>{tr(x)}</th>)}</tr></thead><tbody>
 {rows.filter(r=>(r.city+' '+r.name+' AS'+r.asn).toLowerCase().includes(query.toLowerCase())).map(r=><tr key={r.city+r.asn+r.mobile}><td>{r.city}</td><td>{r.name} AS{r.asn}</td><td>{tr(r.mobile?'Мобільний':'Фіксований')}</td><td>{r.count}</td><td>{r.download}</td><td>{r.upload}</td></tr>)}
 </tbody></table></div></>}
 </section>;
}
