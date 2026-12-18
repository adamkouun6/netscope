import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const live=process.argv.includes('--live');
const origin=live?'https://netscope.org.uk':'http://127.0.0.1:3019';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 for(const width of [390,1366,320]){
 const p=await browser.newPage({viewport:{width,height:width===320?700:860},isMobile:width<600,hasTouch:width<600,reducedMotion:width===320?'reduce':'no-preference'});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(12000);
 await p.goto(origin+'/speed',{waitUntil:'domcontentloaded'});
 const click=sel=>p.locator(sel).first().click();
 await p.locator('.meter-start').waitFor();
 if(width!==390)await click('.theme-toggle');
 await p.waitForTimeout(480);
 const shot=async name=>p.screenshot({path:'test-results/meter-'+width+'-'+name+'.png'});
 const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)));
 await shot('initial');await fit();
 await click('.meter-gear');
 await fit();await shot('settings');
 const modes=p.locator('.meter-sheet .speed-mode button');
 assert.equal(await modes.count(),3);
 assert.match(await p.locator('.meter-sheet .segment[role="group"] button[aria-pressed="true"]').innerText(),/Cloudflare/);
 assert.equal(await p.locator('.meter-sheet .meter-check input').isChecked(),false);
 await modes.filter({hasText:/Економний/}).click();
 await click('.meter-apply');
 if(width===320){await p.close();continue}
 await click('.meter-start');
 await click('.meter-actions button');
 await p.locator('.meter-start').waitFor();
 await click('.meter-start');
 await p.locator('.meter-end').waitFor({timeout:40000});
 const r=await p.evaluate(()=>JSON.parse(localStorage.getItem('netscope:speed-history'))[0]);
 assert.ok(r.version===3&&r.download>0&&r.upload>0&&r.bytesTransferred<=16*1048576);
 await p.waitForTimeout(500);await fit();await shot('end');
 await click('.meter-actions button:first-child');
 await p.locator('.meter[data-phase="3"]').waitFor();
 await shot('transfer');
 await p.locator('.meter-end').waitFor({timeout:30000});
 await click('.meter-actions button:last-child');
 await p.locator('.meter-sheet .speed-insights').waitFor();
 await fit();await click('.meter-head button');
 await click('.meter-footer button:last-child');await p.locator('.meter-sheet table').first().waitFor();await fit();
 await click('.meter-head button');
 console.log(width,r.node,r.download,r.upload,errors);
 assert.deepEqual(errors,[]);
 await p.close();
 }
}finally{await browser.close()}
