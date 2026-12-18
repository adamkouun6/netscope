import { median } from './contracts';

export type Point = { at: number; ms: number | null; down?:number|null; up?:number|null };
export const interval = 5000;
export function variations(points:Point[]){
  return points.map((p,i)=>{
    const prev=points[i-1];
    return p.ms!==null && prev?.ms!=null && p.at-prev.at<interval*1.6
      ? Math.abs(p.ms-prev.ms) : null;
  });
}
export function stats(points: Point[]) {
  const values = points.flatMap(p => p.ms === null ? [] : [p.ms]).sort((a,b) => a-b);
  const failures = points.length - values.length;
  const runs: {start:number; end:number; count:number}[] = [];
  for (const [i,p] of points.entries()) {
    if (p.ms !== null) continue;
    const last = runs.at(-1);
    if (last && points[i-1]?.ms === null && p.at-last.end < interval*1.6) {
      last.end = p.at;
      last.count++;
    } else runs.push({start:p.at,end:p.at,count:1});
  }
  return { median: median(values), p95: values[Math.ceil(values.length*.95)-1] ?? null, failures, runs };
}
