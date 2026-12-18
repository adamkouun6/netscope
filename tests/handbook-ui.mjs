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
 for(let i=0;i<50;i++){
   if(await fetch(root+'/readyz').then(r=>r.ok).catch(()=>false))break;
   await new Promise(r=>setTimeout(r,100));
 }
 await page.goto(root,{waitUntil:'domcontentloaded'});
 await page.locator('footer a[href="/about"]').click();
 await page.getByText(/За NetScope стоїть одна людина/).waitFor();
 await page.locator('main a[href="/guide"]').click();
 await page.locator('#mbps').waitFor();
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:860});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  assert.equal(await page.locator('article').count(),8);
  await page.screenshot({path:'test-results/handbook-'+width+'.png'});
 }
 await page.locator('nav a[href="#dns"]').click();
 await page.waitForURL('**/guide#dns');
 await page.locator('#mbps').press('ArrowRight');
 assert.match(await page.locator('output').innerText(),/110/);
 await page.getByRole('link',{name:'EN'}).click();
 await page.waitForURL('**/en/guide');
 await page.getByText('Network guide',{exact:true}).first().waitFor();
 assert.equal(await page.locator('meta[property="og:locale"]').getAttribute('content'),'en_US');
 assert.doesNotMatch(await page.locator('main').innerText(),/[а-яіїєґ]/i);
 await page.locator('header a[href="/en/about"]').click();
 await page.getByText(/One person is behind/).waitFor();
 console.log('Handbook passed');
}finally{await browser?.close();app.kill()}

