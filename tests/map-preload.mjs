import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const root=process.argv[2]||'http://127.0.0.1:3029';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const page=await browser.newPage({isMobile:true,viewport:{width:390,height:844}});
 const requests=[];
 page.on('request',r=>{const path=new URL(r.url()).pathname;if(['/api/service-map','/api/outages'].includes(path))requests.push(path)});
 await page.goto(root+'/outages');
 await page.locator('.atlas-scroll svg path').first().waitFor();
 await page.locator('.feed-grid').waitFor();
 console.log(await page.evaluate(()=>performance.getEntriesByType('resource').filter(r=>r.name.match(/api\/(service-map|outages)$/)).map(r=>[r.name,r.initiatorType,r.startTime,r.responseEnd])));
 assert.deepEqual(requests.sort(),['/api/outages','/api/service-map']);
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/service-map') && r.ok()),page.waitForResponse(r=>r.url().endsWith('/api/outages') && r.ok()),page.locator('.hero button').click()]);
 await page.locator('.hero button:enabled').waitFor();

 assert.equal(requests.filter(p=>p==='/api/service-map').length,2);
 assert.equal(requests.filter(p=>p==='/api/outages').length,2);
}finally{await browser.close()}

