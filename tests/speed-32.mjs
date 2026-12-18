import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const root='http://127.0.0.1:3132';
const xml=await (await fetch(root+'/sitemap.xml')).text();
const urls=Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g),m=>m[1]);
assert.equal(new Set(urls).size,50);
for(const url of urls){
 const path=new URL(url).pathname;
 const r=await fetch(root+path,{redirect:'manual'});
 assert.equal(r.status,200,path);
 const html=await r.text();
 assert.ok(html.includes('lang="'+(path.startsWith('/en')?'en':'uk')+'"'),path);
 const canonical=html.match(/<link [^>]*rel="canonical"[^>]*>/i)?.[0];
 assert.ok(canonical?.includes('href="'+url+'"'),path+' '+canonical);
 for(const lang of ['uk','en'])assert.ok(html.toLowerCase().includes('hreflang="'+lang.toLowerCase()+'"'),path+' '+lang);
 if(path.endsWith('/speed'))assert.ok(html.includes('WebApplication'));
}
console.log('50 URLs OK');
const b=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const p=await b.newPage();
 p.setDefaultTimeout(6000);
 const errors=[],transfers=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.on('request',r=>{if(/__down|__up|\/speed\/(down|up)|\/api\/(download|upload)/.test(r.url()))transfers.push(r.url())});
 let count=0;
 await p.route('**/api/identity',r=>r.fulfill({json:++count===1?{}:{scope:'public',ip:'192.0.2.55',family:4,isp:'Demo ISP',probes:{v4:null,v6:null},privacy:{reasons:[]},requestHeaders:{}}}));
 await p.goto(root+'/speed');
 const hero=p.locator('.speed-hero:visible');
 await hero.locator('.meter-footer .inline-button').click();
 await hero.getByText(/Demo ISP/).waitFor();
 const lang=p.locator('.language-switch:visible');
 for(const width of [1366,768,390,320]){
   await p.setViewportSize({width,height:850});
   if(width===768||width===390){
     await p.locator('.theme-toggle:visible').click();
     await p.waitForFunction(theme=>document.documentElement.dataset.theme===theme,width===768?'black':'light');
   }
   for(const en of [false,true]){
     await p.getByRole('button',{name:en?'Start speed test':'Почати тест швидкості',exact:true}).waitFor();
     assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width));
     // P1.2: duration, data ceiling and IP visibility in one line above the start button
     assert.match(await hero.innerText(),en?/≈10 s per direction · up to 1 GiB · servers see your IP/:/≈10 с на кожен напрямок · до 1 ГіБ · сервери бачать IP/);
     assert.doesNotMatch(await hero.innerText(),/512/);
     if(!en&&[390,1366].includes(width))await p.screenshot({path:'test-results/speed-32-'+width+'.png'});
     await lang.click();await p.waitForURL(root+(en?'/speed':'/en/speed'));
   }
 }
 await p.goBack();
 await p.waitForFunction(()=>document.documentElement.lang==='en');
 await p.goForward();
 await p.waitForFunction(()=>document.documentElement.lang==='uk');
 await hero.locator('.meter-gear').click();
 const auto=hero.locator('.meter-check input');
 assert.equal(await auto.isChecked(),true);
 await hero.locator('.meter-apply').click();
 await hero.locator('.mode-shortcut').press('Enter');
 assert.match(await hero.innerText(),/Економний · до 16 МіБ/);
 assert.doesNotMatch(await hero.innerText(),/1 ГіБ/);
 await hero.locator('.meter-gear').click();
 await auto.uncheck();
 await hero.locator('.meter-apply').click();
 assert.deepEqual(transfers,[]);
 console.log('Widths, languages, retry, options, keyboard passed');
 if(process.argv.includes('--live')){
   await hero.locator('.meter-start').press('Enter');
   await hero.getByText('Зупинити тест').waitFor();
   await lang.click();
   await p.waitForFunction(()=>localStorage.getItem('netscope:speed-history'),null,{timeout:45000}).catch(async e=>{console.log((await hero.innerText()).slice(0,500));throw e});
   const item=await p.evaluate(()=>JSON.parse(localStorage.getItem('netscope:speed-history'))[0]);
   console.log(item.download,item.upload,item.bytesTransferred,item.uploadConfirmation,item.selection);
   assert.ok(['header','body','status'].includes(item.uploadConfirmation));
   assert.ok(item.bytesTransferred<=16*1048576&&item.download>0&&item.upload>0);
   await lang.click();
   await p.waitForURL(root+"/speed");
   await hero.getByText('Звіт для підтримки',{exact:true}).click();
   const report=p.locator('.report-dialog');
   assert.equal(await report.locator('input').isChecked(),false);
   assert.doesNotMatch(await report.locator('pre').innerText(),/192\.0\.2\.55/);
   await report.getByText('JSON',{exact:true}).click();
   const raw=await report.locator('pre').innerText();
   assert.doesNotMatch(raw,/192\.0\.2\.55/);
   const saved=JSON.parse(raw).speed;
   for(const key of ['minimum','idle','bytesTransferred','selection','uploadConfirmation'])assert.deepEqual(saved[key],item[key]);
   await report.getByText('Текст',{exact:true}).click();
   const text=await report.locator('pre').innerText();
   assert.match(text,/Мінімальний пінг/);
   assert.match(text,/Медіанний пінг/);
   assert.match(text,/cf-meta-upload-bytes/);
   assert.doesNotMatch(text,/192\.0\.2\.55/);
 }
 assert.deepEqual(errors,[]);
}finally{await b.close()}
