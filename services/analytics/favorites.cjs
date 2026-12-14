const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
 try{
 const p=await browser.newPage({viewport:{width:1440,height:840},hasTouch:true});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(5000);
 const click=name=>p.getByRole('button',{name,exact:true}).click();
 const open=()=>p.locator('.menu-trigger').click();
 const items=p.locator('.favorites a');
 const order=async()=>items.evaluateAll(nodes=>nodes.map(n=>n.hash));
 const drag=async(from,to,touch=false)=>{
   const handles=p.locator('.drag-handle');
   const box=await handles.nth(from).boundingBox(),dest=await handles.nth(to).boundingBox();
   const x=box.x+12,y=box.y+20,last=dest.y+20;
   if(touch){
     const session=await p.context().newCDPSession(p);
     const send=(type,y)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
     await send('touchStart',y);await send('touchMove',last);await send('touchEnd');await session.detach();
   }else{
     await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,last,{steps:12});await p.mouse.up();
   }
 };
 await p.goto('http://127.0.0.1:3009/#overview');
 await open();
 for(const name of ['Мій IP','Спідтест','Збої'])await click('Обране · '+name);
 await drag(0,2);
 assert.deepEqual(await order(),['#speed','#outages','#overview']);
 await click('Закріпити меню');
 await p.locator('aside.docked').waitFor();
 await items.first().click();
 await p.waitForURL('**/#speed');
 await p.locator('aside.docked').waitFor();
 await p.reload();
 await p.locator('aside.docked').waitFor();
 assert.deepEqual(await order(),['#speed','#outages','#overview']);
 await p.locator('.drag-handle').nth(2).press('ArrowUp');
 assert.deepEqual(await order(),['#speed','#overview','#outages']);
 await click('Switch to English');
 await p.locator('.group-toggle').filter({hasText:'Analytics'}).click();
 await p.getByRole('link',{name:'My speed',exact:true}).click();
 await p.locator('.compare .bench').waitFor();
 for(const width of [1440,1024,798,740,390]){
   await p.setViewportSize({width,height:840});
   await p.locator('aside.docked').waitFor({state:width===390?'hidden':'visible'});
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
 }
 await open();
 await p.locator('dialog.side-nav').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
 await drag(2,0,true);
 assert.deepEqual(await order(),['#outages','#speed','#overview']);
 await p.keyboard.press('Escape');
 await p.setViewportSize({width:1280,height:840});
 await click('Unpin menu');
 await p.reload();await open();await items.first().waitFor();
 assert.deepEqual(await order(),['#outages','#speed','#overview']);
 assert.deepEqual(errors,[]);
 console.log('PASS: mouse, keyboard, touch, pin, page navigation, reload, viewport switch, unpin');
 }finally{await browser.close()}
})();


