export type EventRow = { title:string; at:number; state:string; url:string };
export type Feed = { name:string; events:EventRow[]; available:boolean };
export type OutageReport = { at:number; feeds:Feed[] };
export const day = 86400000;
export function bins(events:EventRow[],at:number) {
  const counts = Array<number>(7).fill(0);
  for(const e of events) {
    const age = Math.floor(at/day)-Math.floor(e.at/day);
    if(age>=0 && age<7 && e.at<=at) counts[6-age]++;
  }
  return counts;
}
