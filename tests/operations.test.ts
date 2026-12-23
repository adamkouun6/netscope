import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from 'yaml';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {snapshot,restore} from '../services/backup.mjs';
import {exporter} from '../services/metrics.mjs';

test('monitoring and CI configuration parses',async()=>{
 for(const name of ['compose.yaml','compose.monitoring.yaml','.github/workflows/ci.yml','infra/monitoring/prometheus.yml','infra/monitoring/provisioning/datasources/source.yml','infra/monitoring/provisioning/dashboards/provider.yml']){
   const config=parse(await readFile(name,'utf8'),{merge:true});
   assert.ok(config);
   if(name==='compose.yaml')assert.ok(config.services.analytics.volumes.includes('analytics-backups:/backups'));
   if(name==='compose.yaml'){
     assert.ok(config.services.cache.volumes.includes('state-data:/data')&&'state-data' in config.volumes);
     assert.deepEqual(config.services.cache.command.slice(0,3),['redis-server','--save','60 1']);
   }
 }
});
test('offline backup restores into an empty destination and rejects corrupted data',async()=>{
 await mkdir('test-results',{recursive:true});
 const dir=await mkdtemp('test-results/recovery-');
 const file=await snapshot(dir);
 const data=JSON.parse(await readFile(file,'utf8'));
 assert.ok(!Object.keys(data.data).some(x=>x.includes('.env')));
 const dest=join(dir,'restored');
 await restore(file,dest);
 for(const name of Object.keys(data.data))assert.deepEqual(await readFile(join(dest,name)),await readFile(name));
 await assert.rejects(restore(file,dest),/EEXIST/);
 data.data['compose.yaml'].contents+='corrupted';
 await writeFile(file,JSON.stringify(data));
 await assert.rejects(restore(file,join(dir,'other')),/checksum/);
});
test('isolated Prometheus endpoint exports numeric counters',async t=>{
 const srv=exporter({snapshot:()=>({active:1,total:9,errors:2,cpu:2,rss:35,p50:1,p95:3,p99:8,lag:20})},'127.0.0.1',0);
 t.after(()=>srv.close());
 await once(srv,'listening');
 const addr=srv.address();
 assert.ok(addr&&typeof addr!=='string');
 const response=await fetch('http://127.0.0.1:'+addr.port+'/metrics');
 const text=await response.text();
 assert.match(text,/netscope_requests_total 9/);
 assert.match(text,/netscope_response_ms\{percentile="p95"\} 3/);
});
