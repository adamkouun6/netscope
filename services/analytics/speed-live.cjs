const {chromium}=require('playwright-core');
(async()=>{
const b=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
try{
const p=await b.newPage({viewport:{width:1100,height:900}});
p.on('pageerror',e=>console.log('page error',e.message));
p.on('console',m=>{if(m.type()==='error')console.log('browser',m.text().slice(0,160))});
p.on('response',r=>{if(r.status()>=400)console.log(r.status(),r.url().split('?')[0])});
p.setDefaultTimeout(5000);
await p.goto('http://127.0.0.1:3009/#speed');
const btn=name=>p.getByRole('button',{name,exact:true}).click();
await btn('Авто · порівняти затримку');
await p.getByRole('button',{name:'Авто · порівняти затримку'}).waitFor({timeout:18000});
console.log((await p.locator('.speed-hero').innerText()).slice(0,240));
for(const node of process.argv.slice(2)){
await btn(node);
await p.getByRole('button',{name:/Швидкий ·/}).click();
await p.getByRole('button',{name:/Запустити тест|Повторити тест/}).click();
await p.locator('.speed-hero [role=alert],.card.speed-insights').first().waitFor({timeout:50000});
console.log(node,(await p.locator('.speed-hero').innerText()).slice(-196));
console.log((await p.locator('.card.speed-insights').first().innerText({timeout:800}).catch(()=>'' )).slice(0,305));
}
}finally{await b.close()}
})();

