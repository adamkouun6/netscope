import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
export async function python(args){
 const runtime=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
 const py=process.env.ANALYTICS_PYTHON||(existsSync(runtime)?runtime:'python3');
 const env={...process.env};
 if(!env.ANALYTICS_PYTHON&&existsSync('test-results/analytics-deps'))env.PYTHONPATH=join(process.cwd(),'test-results/analytics-deps');
 return promisify(execFile)(py,args,{env,timeout:600000,windowsHide:true});
}
export async function reports(place){
 const now=new Date();
 const last=new Date(Date.UTC(now.getUTCFullYear(),3*Math.floor(now.getUTCMonth()/3),0));
 const period=last.toISOString().slice(0,7);
 if(period<place.period)return;
 const year=period.slice(0,4),q=String(Number(period.slice(5))/3);
 const root=await fs.mkdtemp(join(tmpdir(),'net-pdf-'));
 const result={...place,period,links:{}};
 try{
 for(const mode of ['mobile','fixed']){
   const link='https://www.speedgeo.net/storage/upload/award-pdf/en/'+(mode==='mobile'?'mobile':'broadband')+'_ukraine_'+year+'q'+q+'.pdf';
   const res=await fetch(link,{signal:AbortSignal.timeout(15000)});
   if(!res.ok||!res.headers.get('content-type')?.includes('pdf'))throw Error('Report '+res.status);
   const file=join(root,mode+'.pdf');
   await fs.writeFile(file,res.body);
   const {stdout}=await python(['services/analytics/report.py',file,year,q]);
   const rows=JSON.parse(stdout);
   if(mode==='mobile'&&!['Kyivstar','Vodafone','lifecell'].every(s=>rows.some(r=>r[0]===s)))throw Error('operators');
   result[mode]=rows;
   result.links[mode]=link;
 }
 return result;
 }finally{await fs.rm(root,{force:true,recursive:true})}
}
