import {spawnSync} from 'node:child_process';
import {openSync,closeSync,mkdirSync,writeFileSync,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('../../',import.meta.url)));
const dir=join('backups','vm-'+new Date().toISOString().replaceAll(':','-'));
mkdirSync(dir,{recursive:true});
const args=['-T','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile=test-results/netscope-known-hosts',
  '-o','UpdateHostKeys=no','-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','ForwardAgent=no',
  '-o','ConnectTimeout=8','-i',join(homedir(),'.ssh','netscope_vm100'),'ops@192.168.110.112'];
const sums=[];
for(const [name,command,required] of [
  ['release','tar czf - src services public infra tests compose*.yaml Dockerfile server.mjs package*.json tsconfig.json next.config.ts postcss.config.mjs .dockerignore .env.example data/*.mmdb',
    ['data/dbip-city-lite.mmdb','data/dbip-asn-lite.mmdb','compose.tunnel.yaml']],
  ['analytics','sudo -n docker compose -f compose.yaml -f compose.tunnel.yaml exec -T analytics tar czf - -C /app/public analytics',
    ['analytics/status.json','analytics/providers.json','analytics/asn.json']]
]){
  const file=name+'.tar.gz',path=join(dir,file);
  const fd=openSync(path,'wx',0o600);
  try{
    const transfer=spawnSync('ssh.exe',[...args,'cd ~/netscope && '+command],{stdio:['ignore',fd,'inherit'],timeout:240000});
    if(transfer.status!==0)throw Error('Transfer failed '+name);
  }finally{closeSync(fd)}
  const list=spawnSync('tar.exe',['-tzf',path],{encoding:'utf8'});
  const entries=list.stdout.split(/\r?\n/);
  if(name==='release'&&!entries.includes('src/app/page.tsx'))
    required.push('src/app/(uk)/page.tsx','src/app/en/[[...section]]/page.tsx');
  if(list.status!==0||!required.every(f=>entries.includes(f))||entries.includes('.env'))throw Error('Invalid archive '+name);
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  sums.push(hash.digest('hex')+'  '+file);
}
writeFileSync(join(dir,'SHA256SUMS'),sums.join('\n')+'\n',{flag:'wx'});
console.log('Checked',dir,sums);
