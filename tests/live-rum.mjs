import {chromium} from 'playwright';
import assert from 'node:assert/strict';
if(!process.argv.includes('--live'))throw Error('Pass --live to verify real Cloudflare analytics');
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const page=await browser.newPage();
 const errors=[];
 page.on('console',msg=>{if(/Content Security Policy/i.test(msg.text()))errors.push(msg.text().slice(0,160))});
 for(const path of ['/','/speed','/privacy']){
   const [script,report]=await Promise.all([
    page.waitForResponse(r=>r.url().startsWith('https://static.cloudflareinsights.com/beacon.min.js')),
    page.waitForResponse(r=>r.url().startsWith('https://netscope.org.uk/cdn-cgi/rum')&&r.request().method()==='POST'&&r.request().frame().url()==='https://netscope.org.uk'+path&&r.request().postData()?.includes('timingsV2')===true),
    page.goto('https://netscope.org.uk'+path)
   ]);
   assert.equal(script.status(),200);
   assert.equal(report.status(),204);
   console.log(path,'beacon',script.status(),'RUM',report.status());
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
