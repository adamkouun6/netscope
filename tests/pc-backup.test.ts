import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {check,decrypt,encrypt,expired,untar} from '../infra/backup/backup.mjs';

function tar(files:Record<string,string>){
  const parts:Buffer[]=[];
  for(const [name,text] of Object.entries(files)){
    const h=Buffer.alloc(512),body=Buffer.from(text),cut=name.length>100?name.lastIndexOf('/'):-1;
    if(cut>0)h.write(name.slice(0,cut),345);
    h.write(name.slice(cut+1),0);h.write(body.length.toString(8).padStart(11,'0'),124);h.write('0',156);
    parts.push(h,body,Buffer.alloc((512-body.length%512)%512));
  }
  return gzipSync(Buffer.concat([...parts,Buffer.alloc(1024)]));
}
const long='./caddy/'+'d'.repeat(80)+'/site.key.json.long';
const data:Record<string,string>={'./env':'A=1','./umami.dump':'x'.repeat(700),'./dump.rdb':'r','./blocklist.pem':'k','./analytics/status.json':'{}',[long]:'c'};
const sums=(f:Record<string,string>)=>Object.entries(f).map(([n,t])=>createHash('sha256').update(t).digest('hex')+'  '+n).join('\n')+'\n';

test('PC backup survives encryption and checks every file',()=>{
  const file=encrypt(tar({...data,'./SHA256SUMS':sums(data)}),'secret');
  const files=check(untar(decrypt(file,'secret')));
  assert.equal(files.get('umami.dump')!.toString(),data['./umami.dump']);
  assert.ok(files.has(long.slice(2)));
  assert.throws(()=>decrypt(file,'wrong'),/пароль/);
  file[file.length-1]^=1;
  assert.throws(()=>decrypt(file,'secret'),/пошкоджений/);
});
test('PC backup rejects incomplete, changed and unsafe archives',()=>{
  const {'./dump.rdb':_,...partial}=data;
  assert.throws(()=>check(untar(tar({...partial,'./SHA256SUMS':sums(partial)}))),/немає dump.rdb/);
  assert.throws(()=>check(untar(tar({...data,'./env':'A=2','./SHA256SUMS':sums(data)}))),/сума/);
  assert.throws(()=>untar(tar({'../evil':'x'})),/Небезпечна/);
});
test('PC backup keeps 30 recent copies and one per month for a year',()=>{
  const names=Array.from({length:500},(_,i)=>'netscope-'+new Date(Date.UTC(2026,0,1+i,11)).toISOString().slice(0,10)+'T110000Z.nsb');
  const gone=new Set(expired([...names,'notes.txt']));
  const kept=names.filter(n=>!gone.has(n));
  assert.ok(names.slice(-30).every(n=>kept.includes(n)));
  assert.equal(new Set(kept.map(n=>n.slice(9,16))).size,12);
  assert.ok(!gone.has('notes.txt')&&kept.length<=42);
});
