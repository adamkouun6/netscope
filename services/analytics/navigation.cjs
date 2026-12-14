const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
 try{
 for(const width of [1440,320]){
 const p=await browser.newPage({viewport:{width,height:860}});
 p.setDefaultTimeout(4500);
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const click=name=>p.getByRole('button',{name,exact:true}).click();
 const open=()=>p.locator('.menu-trigger').click();
 const group=name=>p.locator('.group-toggle').filter({hasText:name}).click();
 const nav=name=>p.locator('nav>div').getByRole('link',{name,exact:true}).click();
 await p.goto('http://127.0.0.1:3009/#analytics/compare');
 await p.getByLabel('Місто порівняння').selectOption('Львів');
 await click('Switch to English');
 assert.equal(await p.getByLabel('Comparison city').inputValue(),'Львів');
 await open();
 for(const name of ['Tools','Calculators','Analytics']){
 await group(name);await group(name);await group(name);
 }
 assert.equal(await p.locator('.sub-links a:visible').count(),18);
 assert.equal(await p.locator('.pin:visible').count(),26);
 for(const b of await p.locator('nav>div .pin:visible').all())await b.click();
 await p.locator('.favorites a').first().waitFor();
 console.log('pins',await p.locator('.favorites a').count());
 await p.keyboard.press('Escape');
 await p.reload();
 await open();
 assert.equal(await p.locator('.favorites a').count(),26);
 await group('Calculators');
 await nav('Subnets and IP');
 await p.locator('main input').first().fill('10.1.2.3');
 await click('Перейти на українську');
 assert.equal(await p.locator('main input').first().inputValue(),'10.1.2.3');
 await click('Switch to English');
 await open();await group('Analytics');await nav('Ukrainian providers');
 await p.locator('main tbody').waitFor();
 await open();await group('Tools');await nav('Privacy (WebRTC / DNS)');
 await p.locator('main h2').first().waitFor();
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
 console.log(width,await p.locator('html').getAttribute('lang'),errors);
 assert.deepEqual(errors,[]);
 await p.close();
 }
 }finally{await browser.close()}
})();

