// CI only. Tests require a local admin instance and Playwright Chromium.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 const root='http://127.0.0.1:3019/';
 await page.goto(root+'privacy');
 await page.getByRole('heading',{level:1,name:'Приватність'}).waitFor();
 await page.getByRole('link',{name:'EN',exact:true}).click();
 await page.getByRole('heading',{level:1,name:'Privacy'}).waitFor();
 await page.goto(root+'#servers');
 await page.getByRole('button',{name:'Запустити симуляцію'}).waitFor();
 await page.getByRole('combobox',{name:'Рушій'}).selectOption('adaptive');
 await page.goto(root+'#speed');
 const btn=name=>page.getByRole('button',{name,exact:true});
 await page.locator('.meter-gear').click();
 await btn('До NetScope').click();
 await page.getByText('Розширені налаштування',{exact:true}).click();
 await btn('Повний · 10 с').click();
 await btn('Готово').click();
 await btn('Почати тест швидкості').click();
 await btn('Повторити тест').waitFor();
 await page.goto(root+'#admin');
 await page.getByText(/P95 ·/).first().waitFor();
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
