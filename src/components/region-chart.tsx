import {useTranslator} from './language';
import regions from '@/lib/regions.json';
import {minimumTests, type ranking} from '@/lib/analytics';

type Row=ReturnType<typeof ranking>[number];
export default function RegionChart({rows,area,select,valid,metricText,metric}:{
 rows:Row[];area:string;select:(id:string)=>void;valid:Row[];metricText:(value:number)=>string;metric:number
}){
 const tr=useTranslator();
 return (
      <svg role="img" viewBox="0 0 1000 680" aria-label={tr("Рейтинг регіонів України")}>
        {regions.map(region=>{
          const row=rows.find(r=>r.id===region.id)!;
          return <path key={row.id} d={region.d} className={area===row.id?'picked':''} onClick={()=>select(row.id)}
            style={{fill:row.rank?'var(--action)':'var(--border)',fillOpacity:row.rank?1-.72*(row.rank-1)/Math.max(1,valid.length-1):.65}}>
            <title>{tr(row.name)} · {tr(row.rank?metricText(row.values![metric]):'Недостатньо тестів')}</title></path>;
        })}
      </svg>
 );
}
