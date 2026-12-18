import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const live=process.argv.includes('--live');
const origin=live?'https://netscope.org.uk':'http://127.0.0.1:3019';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 for(const width of live?[1366,390]:[1366,390,320,768]){
 const p=await browser.newPage({viewport:{width,height:860},isMobile:width<600,hasTouch:width<600,reducedMotion:width===320?'reduce':'no-preference'});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(11000);
 if(!live)await p.route('**/api/identity',async route=>{
   const response=await route.fetch();
   const profile=await response.json();
   await route.fulfill({json:{...profile,scope:'public',ip:width===320?'2001:db8:abcd:1234:abcd:1111:3333:4567':'203.113.112.122',family:width===320?6:4,lat:50.45,lon:30.52,city:'Київ',country:'Україна',isp:'Тестовий провайдер',asn:64500}});
 });
 const request=p.waitForResponse(r=>r.url().endsWith('/api/identity'));
 await p.goto(origin,{waitUntil:'domcontentloaded'});
 const profile=await (await request).json();
 const home=p.locator('#ns-home');
 await home.locator('.world').waitFor();
 await p.waitForFunction(()=>document.querySelector('#ns-home .bottom span')?.textContent.includes('/3'));
 if(profile.ip)assert.ok(await home.locator('.ip').innerText()===profile.ip);
 if(profile.asn)assert.ok((await home.locator('.facts').innerText()).includes('AS'+profile.asn));
 if(width!==390)await p.locator('.theme-toggle').click();
 await p.waitForTimeout(400);
 const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('#ns-home .fact,#ns-home .ip,#ns-home .home-hero,#ns-home .tile')].every(e=>e.scrollWidth<=e.clientWidth+1)),'overflow '+width);
 await fits();
 const signature=()=>home.locator('canvas').evaluate(c=>{
   const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
   let hash=0;
   for(let i=0;i<pixels.length;i+=4)hash=Math.imul(hash^pixels[i],16777619);
   return hash;
 });
 const first=await signature();await p.waitForTimeout(400);
 assert.equal(first===await signature(),width===320);
 if(!live)await p.screenshot({path:'test-results/home-'+width+'.png'});
 await home.locator('[aria-controls=technical]').click();
 await p.locator('#technical').waitFor();await fits();
 await home.locator('.refresh').click();
 await p.waitForFunction(()=>document.querySelector('#ns-home .bottom span')?.textContent.includes('/7'));
 await home.locator('.action').click();
 await p.locator('.meter-start').waitFor();
 assert.equal(new URL(p.url()).pathname,'/speed');
 assert.deepEqual(errors,[]);
 console.log(width,'OK',profile.scope,'has location',profile.lat!=null);
 await p.close();
 }
}finally{await browser.close()}
