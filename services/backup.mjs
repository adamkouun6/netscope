import {readFile,writeFile,mkdir,readdir,rename,unlink,stat} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const files=['atlas','content_management','dns_server','email_server','providers','speed','status','top_level_domain','web_hosting','zones'].map(k=>'public/analytics/'+k+'.json');
const configs=['compose.yaml','compose.monitoring.yaml','Dockerfile','infra/Caddyfile','infra/monitoring/prometheus.yml','infra/monitoring/dashboards/netscope.json','infra/monitoring/provisioning/dashboards/provider.yml','infra/monitoring/provisioning/datasources/source.yml'];
const digest=s=>createHash('sha256').update(s).digest('hex');
const folder=process.env.BACKUP_DIR||'backups';
export async function snapshot(dir=folder,analyticsOnly=false){
 const data={};
 for(const file of analyticsOnly?files:[...files,...configs]){
  const contents=await readFile(file,'utf8');
  if(file.endsWith('.json'))JSON.parse(contents);
  data[file]={contents,sha256:digest(contents)};
 }
 await mkdir(dir,{recursive:true});
 const id=new Date().toISOString().replaceAll(':','-')+'-'+randomUUID();
 const path=join(dir,'netscope-'+id+'.json');
 await writeFile(path+'.tmp',JSON.stringify({version:1,analyticsOnly,data}),{flag:'wx',mode:0o600});
 await rename(path+'.tmp',path);
 return path;
}
export async function restore(path,out){
 const {data,analyticsOnly,version}=JSON.parse(await readFile(path,'utf8'));
 if(version!==1||typeof analyticsOnly!=='boolean')throw Error('Unknown backup format');
 const names=analyticsOnly?files:[...files,...configs];
 for(const name of names){
  const entry=data[name];
  if(!entry||digest(entry.contents)!==entry.sha256)throw Error('Invalid checksum for '+name);
 }
 await mkdir(out);
 for(const name of names){
  await mkdir(join(out,name,'..'),{recursive:true});
  await writeFile(join(out,name),data[name].contents,{flag:'wx'});
 }
}
export async function daily(){
 const dir=join(folder,'daily');
 await mkdir(dir,{recursive:true});
 const entries=(await readdir(dir)).filter(s=>/^netscope-\d{4}-\d\d-\d\dT[\d.-]+Z-[a-f0-9-]{36}\.json$/.test(s)).sort();
 if(entries.length&&(await stat(join(dir,entries.at(-1)))).mtimeMs>Date.now()-86400000)return;
 await snapshot(dir,true);
 for(const old of entries.slice(0,Math.max(0,entries.length-13)))await unlink(join(dir,old));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(e=>{console.error(e.message);process.exitCode=1});
}
async function main(){
 const [, ,action,file,out]=process.argv;
 if(action==='restore'&&file&&out)await restore(file,out);
 else if(!action)console.log(await snapshot());
 else throw Error('Usage: node services/backup.mjs [restore file new-directory]');
}
