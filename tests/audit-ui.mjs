import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:net';
const tmp=createServer().listen(0,'127.0.0.1');
await once(tmp,'listening');
const port=tmp.address().port;
tmp.close();await once(tmp,'close');
const root='http://127.0.0.1:'+port;
const app=spawn(process.execPath,['server.mjs'],{windowsHide:true,stdio:'inherit',env:{...process.env,NET_SCOPE_MODE:'public',GEO_MONITOR:'0',ANALYTICS_UPDATE:'0',BIND_HOST:'127.0.0.1',PORT:String(port)}});
let browser;
try{
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.on('pageerror',e=>console.log(e.message));
 page.setDefaultTimeout(5500);
 await page.route('**/*',route=>new URL(route.request().url()).origin===root?route.continue():route.abort());
 await page.addInitScript(()=>localStorage.setItem('netscope-language','uk'));
 for(let i=0;i<50;i++){
   if(await fetch(root+'/readyz').then(r=>r.ok).catch(()=>false))break;
   await new Promise(r=>setTimeout(r,100));
 }
 for(const [path,title] of [['/','My IP'],['/speed','Internet speed test'],['/outages','Internet and service'],['/missing-page','Page not found']]){
   const response=await page.goto(root+'/en'+(path==='/'?'':path),{waitUntil:'domcontentloaded'});
   assert.equal(response.status(),path==='/missing-page'?404:200);
   await page.waitForFunction(title=>document.title.startsWith(title),title).catch(async e=>{console.log(await page.title(),(await page.locator('body').innerText()).slice(0,450));throw e});
   if(path==='/speed')await page.locator('.meter-start:visible').waitFor();
   const body=await page.locator('body').innerText();
   assert.doesNotMatch(body,/Приватність|Збій/);
   if(path==='/speed')assert.match(body,/512 MiB/);
   if(path==='/missing-page')assert.equal(await page.locator('nav a').count(),5);
   console.log(path,await page.title(),await page.evaluate(()=>document.documentElement.scrollWidth));
 }
}finally{await browser?.close();app.kill()}
