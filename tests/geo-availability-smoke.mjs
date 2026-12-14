import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
let first;
try{
 for(const width of [390,1366]){
   const page=await browser.newPage({viewport:{width,height:900}});
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   const methods=[];
   page.on('request',r=>{if(r.url().endsWith('/api/geo-availability'))methods.push(r.method())});
   const result=page.waitForResponse(r=>r.url().endsWith('/api/geo-availability'));
   await page.goto('http://127.0.0.1:3026/outages');
   const response=await result;
   const summary=await response.json();
   console.log(width,response.status(),summary.phase,Object.keys(summary.results).length);
   assert.ok(response.ok());
   if(first)assert.deepEqual(summary,first);
   first=summary;
   await page.locator('.geo-results').waitFor();
   assert.equal(await page.locator('.geo-check button').count(),0);
   assert.equal(await page.locator('.service-list button img').count(),25);
   assert.equal(Object.keys(summary.results).length,14);
   assert.equal(await page.locator('.geo-results>div').count(),4);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.locator('.geo-check').getByText(/GET · diia\.gov\.ua/).waitFor();
   await page.locator('.service-list button').filter({hasText:'Instagram'}).click();
   await page.locator('.geo-check').getByText(/HEAD · www\.instagram\.com/).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   for(const [name,url] of Object.entries({'Приват24':'next.privat24.ua/',lifecell:'www.lifecell.ua/uk/',
     'Укрпошта':'www.ukrposhta.ua/ua','Vodafone Україна':'www.vodafone.ua/',Steam:'store.steampowered.com/',
     Zoom:'www.zoom.com/',YouTube:'www.youtube.com/'})){
     await page.locator('.service-list button').filter({hasText:name}).click();
     await page.locator('.geo-check').getByText('HEAD · '+url).waitFor({timeout:3000});
     assert.equal(await page.locator('.geo-results>div').count(),4);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }
   await page.locator('.service-list button').filter({hasText:'monobank'}).click();
   await page.locator('.signal-detail h3').filter({hasText:'monobank.ua'}).waitFor();
   assert.equal(await page.locator('.geo-results>div').count(),4);
   assert.deepEqual(methods,['GET']);
   assert.deepEqual(errors,[]);
   await page.close();
 }
}finally{await browser.close()}
