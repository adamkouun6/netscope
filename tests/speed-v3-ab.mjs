// Run against the local admin build. --live opts into four external tests of 256 MiB each.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
const root='http://127.0.0.1:3019/';
try{
 const p=await browser.newPage();
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 if(!process.argv.includes('--live')){
   await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
   await p.goto(root+'#servers');
   await p.getByRole('combobox',{name:'Рушій'}).selectOption('ab');
   for(const rate of ['100','500','1000']){
     await p.locator('label').filter({hasText:'↓ Мбіт/с'}).locator('select').first().selectOption(rate);
     await p.getByRole('button',{name:'Запустити симуляцію'}).click({timeout:12000});
     await p.waitForFunction(rate=>{
       const rows=JSON.parse(localStorage.getItem('netscope:calibration:v2')||'[]');
       return rows.length===2&&rows.every(r=>r.rate===Number(rate));
     },rate,{timeout:70000});
     const rows=await p.evaluate(()=>JSON.parse(localStorage.getItem('netscope:calibration:v2')));
     console.log(rows.map(({engine,rate,up,down,refUp,refDown})=>({engine,rate,up,down,refUp,refDown})));
     assert.deepEqual(rows.map(r=>r.engine),[2.1,3]);
     assert.ok(rows.every(r=>!r.interrupted&&r.down>0&&r.up>0));
     const current=rows[1];
     assert.ok(Math.abs(current.up/current.refUp-1)<.05&&Math.abs(current.down/current.refDown-1)<.05);
   }
 }else{
   await p.goto(root+'speed');
   const hero=p.locator('.speed-hero');
   for(const [node,v] of [['Київ · Hosting Ukraine',2],['Київ · Hosting Ukraine',3],['Інтернет · Cloudflare',3],['Інтернет · Cloudflare',2]]){
     await hero.locator('.meter-gear').click();
     if(!await hero.locator('.meter-advanced').evaluate(el=>el.open))await hero.locator('.meter-advanced summary').click();
     await hero.locator('select').first().selectOption(String(v));
     await hero.getByRole('button',{name:node,exact:true}).click();
     await hero.getByRole('button',{name:/Звичайний/}).click();
     await hero.locator('select').last().selectOption('256');
     await hero.locator('.meter-apply').click();
     await hero.getByRole('button',{name:/Почати тест швидкості/}).click();
     await hero.getByRole('button',{name:/Повторити тест/}).waitFor({timeout:45000});
     const r=await p.evaluate(()=>JSON.parse(localStorage.getItem('netscope:speed-history'))[0]);
     console.log(JSON.stringify({node:r.node,v:r.version,down:r.download,up:r.upload,median:r.idle,min:r.minimum,jitter:r.jitter,bytes:r.bytesTransferred,stages:r.stages.map(s=>[s.mean,s.duration,s.parallel??r.streams,s.slices?.length])}));
     assert.equal(r.version,v===2?2.1:3);
     assert.ok(!r.interrupted&&r.bytesTransferred<=256*1048576);
   }
 }
 assert.deepEqual(errors,[]);
} catch(e){
 for(const p of browser.contexts().flatMap(c=>c.pages()))console.error((await p.locator('main').innerText()).slice(0,1250));
 throw e;
}finally{await browser.close()}
