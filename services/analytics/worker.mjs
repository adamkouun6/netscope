import {refresh} from './update.mjs';
if(process.send)process.on('disconnect',()=>process.exit(0));
import {daily} from '../backup.mjs';
const run=async()=>{
 try{await daily()}catch(error){console.error('Analytics backup failed',error.name)}
 try{await refresh()}catch(error){console.error('Analytics update failed',error.name)}
};
if(process.argv.includes('--once'))await refresh();
else {
  const timer=setInterval(run,3600000);
  process.on('SIGTERM',()=>clearInterval(timer));
  await run();
}
