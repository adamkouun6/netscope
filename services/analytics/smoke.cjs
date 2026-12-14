const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
try{
for(const width of [1440,390]){
const page=await browser.newPage({viewport:{width,height:960}});
page.setDefaultTimeout(4000);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:3009/#analytics');
const open=()=>page.getByRole('button',{name:'NetScope — відкрити меню'}).click();
const link=async name=>{
  if(!await page.getByRole('dialog').isVisible())await open();
  const group=page.locator('.group-toggle').filter({hasText:'Аналітика'});
  if(await group.getAttribute('aria-expanded')==='false')await group.click();
  await page.locator('.side-nav nav>div').getByRole('link',{name,exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
};
const btn=name=>page.getByRole('button',{name,exact:true}).click();
const table=page.locator('.stats-card tbody tr').first();
await table.waitFor();
console.log(width,await table.innerText(),await page.evaluate(()=>document.documentElement.scrollWidth));
await page.locator('.speed-geo path').nth(2).dispatchEvent('click');
console.log(await page.locator('.speed-geo select').inputValue());
await btn('Мобільний');await btn('Міста');
await page.getByRole('searchbox').fill('Львів');
assert.match(await table.innerText(),/Львів/);
await open();
assert.equal(await page.locator('.group-toggle').count(),3);
await page.keyboard.press('Escape');
await page.getByRole('dialog').waitFor({state:'hidden'});
await open();
await btn('Аналітика');await btn('Обране · ASN України');
await page.reload();await table.waitFor();
await open();assert.equal(await page.locator('.favorites a').first().innerText(),'ASN України');
for(const name of ['Світовий рейтинг','Атлас інтернету','ASN України','Доменні зони','Частка сайтів','Популярність CMS','Топ-100 поштових сервісів','Топ-100 DNS-провайдерів','Топ-100 хостингів']){
if(name==='Частка сайтів')await btn(name);else await link(name);await table.waitFor();console.log(name,await table.innerText());
await btn('Наступна сторінка');
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
}
await link('Провайдери України');
await page.goBack();
await page.waitForURL('**/#analytics/web_hosting');
await table.waitFor();
await open();
await page.mouse.click(width-4,200);
await page.getByRole('dialog').waitFor({state:'hidden'});
await btn('Чорна тема');await open();await btn('Закрити меню');
assert.deepEqual(errors,[]);await page.close();
}
}finally{await browser.close()}
})();


