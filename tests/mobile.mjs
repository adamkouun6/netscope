import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const page=await browser.newPage({isMobile:true,hasTouch:true});
 const problems=[];
 page.on('pageerror',e=>problems.push(e.message));
 page.on('console',msg=>{if(/Content Security Policy|hydration failed/i.test(msg.text()))problems.push(msg.text().slice(0,180))});
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 const root='http://127.0.0.1:'+(process.argv.includes('--admin')?'3019':'3029');
 for(const width of [320,390,768]){
   await page.setViewportSize({width,height:820});
   for(const path of ['/','/speed','/lookup','/monitor','/outages','/tools/dns','/stats/ukraine','/calc/subnet']){
     const res=await page.goto(root+path);
     assert.equal(res.status(),200,path);
     await page.locator('main h1').first().waitFor({timeout:3000}).catch(async e=>{
       console.log({path,width,problems:problems.slice(-2),text:(await page.locator('body').innerText()).slice(0,140)});throw e
     });
     assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),'https://netscope.org.uk'+path);
     const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
     if(overflow>1)problems.push({path,width,overflow});
   }
 }
 await page.goto(root+'/');
 await page.locator('#ns-home .action[href="/speed"]').click();
 await page.locator('.meter-start').waitFor({timeout:6000});
 await page.goBack();
 await page.getByRole('heading',{name:'Мій IP, провайдер і мережа'}).waitFor({timeout:6000});
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'Звіт',exact:true}).waitFor();
 await page.getByRole('button',{name:/Switch to English/}).click();
 await page.getByRole('heading',{name:'My IP, ISP and network'}).waitFor({timeout:5000});
 await page.locator('button[aria-controls="technical"]').click();
 await page.getByRole('tab',{name:'My device'}).click();
 await page.getByRole('button',{name:'Check WebGL and Canvas'}).click();
 await page.getByRole('button',{name:/Перейти на українську/}).click();
 await page.getByRole('heading',{name:'Мій IP, провайдер і мережа'}).waitFor({timeout:5000});
 await page.goto(root+'/#speed');
 await page.locator('.meter-start').waitFor({timeout:6000});
 assert.deepEqual(problems,[]);
 console.log('24 mobile page checks, navigation and legacy links passed');
}finally{await browser.close()}
