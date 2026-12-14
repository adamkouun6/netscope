const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
try{
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
page.setDefaultTimeout(7000);
await page.goto('http://127.0.0.1:3009/#speed');
const open=()=>page.getByRole('button',{name:'NetScope — відкрити меню'}).click();
const link=async name=>{
  if(!await page.getByRole('dialog').isVisible())await open();
  const group=page.locator('.group-toggle').filter({hasText:'Аналітика'});
  if(await group.getAttribute('aria-expanded')==='false')await group.click();
  await page.locator('.side-nav nav>div').getByRole('link',{name,exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
};
const btn=name=>page.getByRole('button',{name,exact:true}).click();
await btn('Запустити тест');
await page.locator('.compare .bench').waitFor({timeout:45000}).catch(async e=>{console.log((await page.locator('main').innerText()).slice(0,800));throw e});
await page.locator('.bench>div').nth(3).waitFor();
console.log(await page.locator('.bench').innerText());
await btn('↑ Віддача');
console.log(await page.locator('.bench').innerText());
assert.equal(await page.locator('.quarters>div').count(),3);
await btn('Дніпро');console.log(await page.locator('.quarters').innerText());
await page.locator('.compare').screenshot({path:'test-results/my-speed.png'});
await page.setViewportSize({width:390,height:900});
await page.goto('http://127.0.0.1:3009/#analytics');
await link('Моя швидкість');await btn('Мобільний');
await page.getByLabel('Місто порівняння').selectOption('Львів');
assert.match(await page.locator('.bench').innerText(),/Львівська/);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
await page.reload();
await page.locator('.bench').getByText('Ваш тест').waitFor();
await link('Провайдери України');
console.log(await page.locator('.stats-card tbody').innerText());
await page.getByLabel('Територія провайдерів').selectOption('/dnipro');
console.log(await page.locator('.stats-card tbody').innerText());
await btn('Фіксований');await btn('Пінг, мс ↕');
console.log(await page.locator('.stats-card tbody tr').first().innerText());
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
assert.deepEqual(errors,[]);
}finally{await browser.close()}
})();
