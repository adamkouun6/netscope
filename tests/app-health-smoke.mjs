// Live integration test for a local instance with Android monitoring enabled.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
try{
 for(const width of [390,1366]){
   const page=await browser.newPage({viewport:{width,height:900}});
   page.setDefaultTimeout(14000);
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto('http://127.0.0.1:3026/outages');
   const panel=page.locator('.app-check');
   const select=async(name)=>page.locator('.service-list button').filter({hasText:name}).click();
   const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await panel.getByText('Каталог послуг Дії',{exact:false}).waitFor();
   for(const [name,pattern] of [['monobank',/Курси валют/],['YouTube',/Пошук показав результати/],['Discord',/iOS/],['Zoom',/Zoom Meetings/],['Telegram',/OONI · UA/],['Нова пошта',/Скарги за типом/]]){
     await select(name);
     await panel.getByText(pattern).first().waitFor();
     await fits();
   }
   await page.getByRole('button',{name:'Міста України'}).click();
   await page.getByLabel('Платформа',{exact:true}).selectOption('iOS');
   await page.getByLabel('Тип проблеми',{exact:true}).selectOption('Вхід');
   await fits();
   assert.deepEqual(errors,[]);
   console.log(width,'OK');
   await page.close();
 }
}finally{await browser.close()}
