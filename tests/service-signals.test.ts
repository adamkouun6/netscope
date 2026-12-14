import {test} from 'node:test';
import assert from 'node:assert/strict';
import {downCount,zbiyCount,parseProbes} from '../src/lib/server/service-signals';
import {catalog} from '../src/lib/service-signals';
import {reportServices} from '../src/lib/service-data';

const now=Date.parse('2026-12-14T10:15:00Z');
test('Down counter belongs to the requested page and current period',()=>{
 const html='<link rel="canonical" href="https://www.down.com.ua/status/monobank"><div data-report-count="0">Повідомлення (24 год)</div> Оновлено о 14.12.2026 o 11:13';
 assert.equal(downCount(html,'monobank',now),0);
 assert.throws(()=>downCount(html,'privat24',now));
 assert.throws(()=>downCount(html,'monobank',now+7200000));
 assert.throws(()=>downCount(html.replace('data-report-count','changed'),'monobank',now));
});
test('Zbiy counts only elapsed hours of a complete Kyiv calendar series',()=>{
 const points=Array.from({length:24},(_,i)=>({x:new Date(Date.parse('2026-12-13T22:00Z')+i*3600000).toISOString(),y:1}));
 const page=()=>JSON.stringify({reportPoints:points}).replaceAll('"','&quot;');
 assert.equal(zbiyCount(page(),now),13);
 assert.throws(()=>zbiyCount(page(),now+86400000));
 points[2].y=-2;
 assert.throws(()=>zbiyCount(page(),now));
 points.splice(2,1);
 assert.throws(()=>zbiyCount(page(),now));
});
test('Geographic web tests keep errors separate and ignore unrelated domains',()=>{
 const row={domain:'diia.gov.ua',probe_cc:'UA',measurement_count:10,ok_count:7,confirmed_count:1,anomaly_count:1,failure_count:1};
 const probes=parseProbes({result:[{...row,probe_cc:'PL'},row,{...row,domain:'example.org'}]});
 assert.deepEqual(Object.keys(probes),[row.domain]);
 assert.deepEqual(probes[row.domain][0],{cc:'UA',total:10,ok:7,failed:1,anomalies:2});
 assert.throws(()=>parseProbes({result:[{...row,ok_count:null}]}));
 assert.ok(Object.keys(catalog).every(name=>reportServices.includes(name)));
});
