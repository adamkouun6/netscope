import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const live=process.argv.includes('--live');
const origin=live?'https://netscope.org.uk':'http://127.0.0.1:3019';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 for(const width of live?[1366,390]:[1366,390,320,768]){
 const p=await browser.newPage({viewport:{width,height:930},isMobile:width<600,hasTouch:width<600,reducedMotion:width===320?'reduce':'no-preference'});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(16000);
 const map=p.waitForResponse(r=>r.url().endsWith('/api/service-map'));
 const signals=p.waitForResponse(r=>r.url().endsWith('/api/service-signals'));
 await p.goto(origin+'/outages',{waitUntil:'domcontentloaded'});
 const tiles=p.locator('.service-list button');
 await tiles.first().waitFor();
 if(width!==390)await p.locator('.theme-toggle').click();
 const data=await (await map).json(),counts=await (await signals).json();
 await p.waitForTimeout(1000);
 assert.equal(await tiles.count(),25);
 assert.ok(await tiles.locator('img').evaluateAll(els=>els.every(e=>e.naturalWidth>0)));
 const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.service-list button')].every(b=>b.scrollWidth<=b.clientWidth+1)), 'overflow '+width);
 await p.screenshot({path:'test-results/outage-'+width+'.png'});
 console.log(width,'feeds',data.feeds.filter(f=>f.available).length,'series',counts.reports.filter(r=>r.hourly).length,'graphs',await tiles.locator('svg').count(),await tiles.first().boundingBox());
 await fits();
 await p.locator('.board-density button').last().click();await fits();
 await p.locator('.board-density button').first().click();
 await p.locator('.board-filters button').last().click();
 await p.locator('.board-filters button').first().click();
 const query=p.locator('.board-search input');
 await query.fill('telegram');assert.equal(await tiles.count(),1);
 await tiles.first().click();
 await p.locator('.signal-detail h3').filter({hasText:'telegram.org'}).waitFor();
 await p.locator('.tile-summary button').click();
 await p.waitForFunction(()=>document.querySelector('.service-filters select')?.value==='Telegram');
 await query.fill('monobank');
 await tiles.first().click();
 await p.locator('.tile-summary button').click();
 await p.waitForFunction(()=>document.querySelector('.service-filters select')?.value==='monobank');
 await fits();assert.deepEqual(errors,[]);
 await p.close();
 }
}finally{await browser.close()}
