import assert from 'node:assert/strict';
import test from 'node:test';
import {components,specs,telegram} from '../src/lib/server/app-health';
import {issueCounts} from '../src/lib/server/service-signals';
import {androidApps} from '../src/lib/app-health';
import {catalog} from '../src/lib/service-signals';
import {complaintDetails} from '../src/lib/service-data';
import {screenStatus} from '../src/lib/server/android-health';

test('API success requires meaningful service-specific data',()=>{
 const samples:Record<string,unknown>={
   monobank:[{currencyCodeA:840,currencyCodeB:980,rateBuy:40,rateSell:41}],
   'Приват24':[{ccy:'USD',base_ccy:'UAH',buy:'40',sale:'41'}],
   Steam:{response:{result:1,player_count:0}},
   YouTube:{title:'Example',type:'video',provider_name:'YouTube'}
 };
 for(const [name,,,,validate] of specs){
   assert.equal(validate(samples[name]),true,name);
   for(const bad of [null,{},[],{error:1},'<html>error</html>'])assert.equal(validate(bad),false);
 }
});
test('Mobile component reports keep independent status and unknowns',()=>{
 const rows=components('Discord',{components:[{name:'iOS',status:'partial_outage'},{name:'Android',status:'operational'}]});
 assert.equal(rows.find(r=>r.label==='iOS')?.status,'outage');
 assert.equal(rows.find(r=>r.label==='Android')?.status,'ok');
 assert.equal(rows.find(r=>r.label==='API')?.status,'unknown');
 assert.ok(components('Zoom',null).every(r=>r.status==='unknown'));
});
test('Telegram reports distinguish no tests from partial success',()=>{
 const rows=telegram({result:[{probe_cc:'UA',ok_count:2,measurement_count:3},{probe_cc:'DE',ok_count:5,measurement_count:4}]},'2026-12-13');
 assert.equal(rows[0].ok,2);
 assert.equal(rows[0].total,3);
 assert.ok(rows.slice(1).every(r=>r.status==='unknown'));
});
test('Only listed complaint categories and platforms are accepted',()=>{
 assert.equal(complaintDetails('device-id','Вхід'),null);
 assert.equal(complaintDetails('iOS','constructor'),null);
 assert.deepEqual(complaintDetails(undefined,undefined),{});
 assert.deepEqual(complaintDetails('Android','Вхід'),{platform:'Android',problem:'Вхід'});
 const item=(name:string)=>'<li class="problem-item"><span class="problem-name">'+name+'</span><span class="problem-count">0</span></li>';
 assert.deepEqual(issueCounts(item('Додаток')+item('unexpected')),{'Додаток':0});
 assert.deepEqual(issueCounts('unavailable'),{});
});
test('Emulator must show the selected app, not just a successful start command',()=>{
 assert.deepEqual(Object.keys(androidApps).sort(),Object.keys(catalog).sort());
 const pkg=androidApps.YouTube;
 const screen='topResumedActivity=ActivityRecord{123 u0 '+pkg+'/.HomeActivity t9}';
 const ui='<node package="'+pkg+'" resource-id="'+pkg+':id/pivot_bar"/>';
 assert.equal(screenStatus(pkg,screen,ui),'opened');
 const search=ui+'<node text="AndroidDevelopers" resource-id="'+pkg+':id/search_query"/><node resource-id="'+pkg+':id/results"/>';
 assert.equal(screenStatus(pkg,screen,search),'opened');
 assert.equal(screenStatus(pkg,screen,search+'<node resource-id="'+pkg+':id/thumbnail_layout"/>'),'search');
 assert.equal(screenStatus(pkg,screen,''),'unknown');
 assert.equal(screenStatus(pkg,'topResumedActivity= com.android.permissioncontroller/.Grant',ui),'blocked');
 assert.equal(screenStatus(androidApps.Instagram,screen,ui),'unknown');
});
