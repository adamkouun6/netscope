import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const root=process.argv[2]||'http://127.0.0.1:3029';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const options={viewport:{width:390,height:844},isMobile:true,hasTouch:true};
 const html=await browser.newPage({...options,javaScriptEnabled:false});
 for(const path of ['/outages','/stats/ukraine']){
   await html.goto(root+path);
   assert.equal(await html.locator('main h1').count(),1);
   assert.ok(await html.locator('main h1').isVisible(),path);
   assert.ok(await html.locator('.map-tabs,.stats-card').first().isVisible(),path);
 }
 await html.close();
 const page=await browser.newPage(options);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(24000);
 await page.goto(root+'/outages');
 const paths=page.locator('.atlas-scroll svg path');
 await paths.first().waitFor();
 console.log('world',await paths.count());
 assert.ok(await paths.count()>100);
 await page.locator('.map-tabs button').nth(1).click();
 await page.locator('.atlas-scroll svg[viewBox="0 0 1000 680"] path').first().waitFor();
 console.log('regions',await paths.count());
 assert.ok(await paths.count()>=24);
 await page.goto(root+'/stats/ukraine');
 await page.locator('.stats-card tbody tr').first().waitFor();
 await page.locator('.stats-controls button').nth(1).click();
 await page.locator('.stats-controls button[aria-pressed=true]').first().waitFor();
 console.log('rows',await page.locator('.stats-card tbody tr').count());
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
