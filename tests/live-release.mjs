import {chromium} from 'playwright';
import assert from 'node:assert/strict';
if(!process.argv.includes('--live'))throw Error('Use --live to contact external speed nodes');
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message.slice(0,160)));
 page.on('console',msg=>{if(/Content Security Policy|hydration failed/i.test(msg.text()))errors.push(msg.text().slice(0,120))});
 const url='https://netscope.org.uk';
 for(const path of ['/','/lookup','/stats/ukraine','/speed']){
   const r=await page.goto(url+path,{waitUntil:'domcontentloaded'});
   assert.equal(r.status(),200);
   await page.waitForSelector('main h1');
   assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),url+path);
   console.log(path,await page.title());
   if(path==='/stats/ukraine')await page.locator('main table').first().waitFor({timeout:10000});
 }
 await page.locator('.meter-gear').click();
 const auto=page.getByRole('button',{name:'Авто · пінг і швидкість'});
 await auto.click({timeout:8000});
 const chosen=page.getByText(/Обрано автоматично/).first();
 await chosen.waitFor({timeout:40000});
 console.log(await chosen.innerText());
 await page.getByText('Порівняння вузлів',{exact:true}).click();
 console.log(await page.locator('.speed-hero ol').innerText());
 await page.getByRole('button',{name:/Економний · 3/}).click();
 await page.locator('.meter-apply').click();
 await page.getByRole('button',{name:'Почати тест швидкості'}).click();
 await page.getByRole('button',{name:'Повторити тест'}).waitFor({timeout:32000});
 console.log(await page.locator('.meter-end').innerText());
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
