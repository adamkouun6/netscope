const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
try{
const p=await browser.newPage({viewport:{width:390,height:850}});
p.setDefaultTimeout(5000);
await p.goto('http://127.0.0.1:3009/#overview');
await p.getByRole('button',{name:'Switch to English'}).click();
await p.locator('.menu-trigger').click();
for(const b of await p.locator('.group-toggle').all())await b.click();
const links=await p.locator('.side-nav a').evaluateAll(nodes=>nodes.map(n=>n.hash));
await p.keyboard.press('Escape');
for(const link of links){
await p.goto('http://127.0.0.1:3009/'+link);
await p.locator('.side-nav a[aria-current=page]').evaluateAll(nodes=>nodes.length);
await p.locator('.side-nav a[href="'+link+'"][aria-current=page]').waitFor({state:'attached'});
await p.locator('main h1:visible').first().waitFor();
if(link.startsWith('#analytics/')&&link!=='#analytics/compare')await p.locator('main tbody:visible').waitFor();
const text=await p.locator('main').innerText();
const errors=text.split('\n').filter(s=>/[а-яіїє]/i.test(s));
if(errors.length) console.log(link,errors.slice(0,6).join(' / ').slice(0,165));
if(await p.evaluate(()=>document.documentElement.scrollWidth)>390)console.log('overflow',link);
}
console.log('Checked',links.length)
}finally{await browser.close()}
})();

