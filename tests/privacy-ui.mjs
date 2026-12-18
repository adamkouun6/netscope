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
 await page.route('**/api/identity',r=>r.fulfill({json:{scope:'public',ip:'8.8.8.8',family:4,probes:{v4:null,v6:null},requestHeaders:{},privacy:{reasons:[]},city:'Kyiv'}}));
 await page.route('**/api/options',r=>r.fulfill({json:{dnsProbe:false,stun:'stun:example.org'}}));
 await page.addInitScript(()=>{
   window.RTCPeerConnection=class{
     createDataChannel(){}
     createOffer(){}
     setLocalDescription(){
       for(const address of ['token.local',window.extra||'8.8.8.8'])this.onicecandidate({candidate:{address,type:'host'}});
       this.onicecandidate({candidate:null});
     }
     close(){}
   }
 });
 await page.goto(root+'/tools/privacy',{waitUntil:'domcontentloaded'});
 const panel=page.locator('.privacy-page');
 await panel.getByText(/тест DNS недоступний/).waitFor();
 await panel.getByText('8.8.8.8').waitFor();
 await panel.getByRole('button',{name:/WebRTC/}).click();
 await panel.getByText(/Публічна адреса збігається/).waitFor();
 await page.evaluate(()=>window.extra='1.1.1.1');
 await panel.getByRole('button',{name:'Повторити перевірку'}).click();
 await panel.getByText(/іншу публічну IP-адресу/).waitFor();
 await panel.locator('summary').click();
 await panel.getByText(/приховав локальну/).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 await page.screenshot({path:'test-results/privacy-mobile.png',fullPage:true});
 await page.setViewportSize({width:1280,height:900});
 await page.getByRole('button',{name:/Switch to English/}).click();
 await panel.getByText(/different public IP/).waitFor();
 assert.doesNotMatch(await panel.innerText(),/[а-яіїєґ]/i);
 console.log('Privacy page passed');
}finally{await browser?.close();app.kill()}
