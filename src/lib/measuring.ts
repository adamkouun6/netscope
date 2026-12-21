// Counts running measurements (speed test, server pick, stability monitor) so that
// background requests such as visitor statistics can wait until the line is idle.
let active=0;
const waiting=new Set<()=>void>();

export function beginMeasurement(){
  active++;
  let done=false;
  return ()=>{
    if(done)return;
    done=true;
    if(--active>0)return;
    const queued=[...waiting];
    waiting.clear();
    for(const wake of queued)wake();
  };
}
export const measuring=()=>active>0;
export function whenIdle():Promise<void>{
  return active===0?Promise.resolve():new Promise(resolve=>waiting.add(resolve));
}
