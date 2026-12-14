import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
const root='http://127.0.0.1:3026';
try{
 for(const width of [390,1366]){
 const page=await browser.newPage({viewport:{width,height:900}});
 const errors=[];
 page.setDefaultTimeout(5500);
 page.on('pageerror',e=>errors.push(e.message));
 let echo=0;
 await page.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin!==root)return route.abort();
   if(u.pathname==='/api/echo')echo++;
   if(u.pathname==='/api/service-map')return route.fulfill({json:{at:Date.now(),feeds:[{name:'Steam',available:true,events:[{start:Date.now()-5000,end:Date.now()-5000,community:true,areas:[],details:[],title:'Report'}]}]}});
   if(u.pathname==='/api/dns')return route.fulfill({json:{queries:[{records:[{type:1}],status:'OK'}]}});
   return route.continue();
 });
 await page.goto(root);
 const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),page.url());
 await page.locator('#ns-home .bottom span').filter({hasText:'3/3'}).waitFor();
 assert.equal(echo,4);
 await fits();
 await page.locator('[aria-controls=technical]').click();
 await page.locator('#technical').waitFor();
 await page.locator('.header-report').click();
 assert.match(await page.locator('.report-preview').innerText(),/Прошу перевірити/);
 assert.equal(await page.locator('.report-dialog input').isChecked(),false);
 await page.keyboard.press('Escape');
 await page.locator('.menu-trigger').click();
 await page.locator('nav a[href="/outages"]').filter({visible:true}).first().click();
 await page.locator('.dns-check summary').click();
 await page.locator('.service-check form input').fill('store.steampowered.com');
 await page.locator('.service-check form button').click();
 await page.getByText(/DNS знайшов/).waitFor();
 await page.getByText('Скарг за добу · 1').first().waitFor();
 if(process.env.LIVE_SIGNALS==='1'){
   await page.locator('.signal-detail .probe-table').waitFor({state:'attached',timeout:15000});
   await page.locator('.signal-detail summary').click();
   await page.locator('.probe-table').getByText('Україна').first().waitFor();
   await fits();
   await page.locator('.service-check button').filter({hasText:'monobank'}).click();
   assert.equal(await page.locator('.signal-sources a').count(),3);
   console.log(await page.locator('.signal-sources').innerText());
 }
 await fits();
 await page.goBack();
 await page.locator('#technical').waitFor();
 assert.deepEqual(errors,[]);
 console.log(width,'OK');
 await page.close();
 }
}finally{await browser.close()}
