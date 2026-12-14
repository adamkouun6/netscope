import {shaper} from './shaper.mjs';
import {speedNode} from './server.mjs';

const [city,origin]=process.argv.slice(2);
const node=speedNode(city,origin,4096,shaper());
process.once('disconnect',()=>process.exit());
node.listen(0,'127.0.0.1',()=>{
  let cpu=process.cpuUsage(),time=performance.now();
  const sample=()=>{
    const next=process.cpuUsage(),now=performance.now();
    const percent=(next.system+next.user-cpu.system-cpu.user)/Math.max(1,now-time)/10;
    const stats=node.stats();
    process.send?.({...stats,port:node.address().port,cpu:Math.round(percent*10)/10,
      rss:Math.round(process.memoryUsage().rss/1048576),uptime:Math.floor(process.uptime())});
    cpu=next;
    time=now;
  };
  setInterval(sample,1000);
  sample();
});
