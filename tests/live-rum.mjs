import {chromium} from 'playwright';
import assert from 'node:assert/strict';
// The site is served directly (no Cloudflare proxy): no analytics beacon may load and CSP must not allow one.
if(!process.argv.includes('--live'))throw Error('Pass --live to check the public site');
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const page=await browser.newPage();
 const beacons=[];
 page.on('request',r=>{if(/cloudflareinsights|\/cdn-cgi\/rum/.test(r.url()))beacons.push(r.url())});
 for(const path of ['/','/speed','/privacy']){
   const response=await page.goto('https://netscope.org.uk'+path);
   assert.doesNotMatch(response.headers()['content-security-policy']??'',/cloudflareinsights/);
   console.log(path,response.status());
 }
 assert.deepEqual(beacons,[]);
}finally{await browser.close()}
