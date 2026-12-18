import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';

const root='http://127.0.0.1:3162';
const trial=process.argv.includes('--policy');
const app=spawn(process.execPath,['server.mjs'],{windowsHide:true,stdio:'inherit',env:{
  ...process.env,NET_SCOPE_MODE:'public',GEO_MONITOR:'0',ANALYTICS_UPDATE:'0',BIND_HOST:'127.0.0.1',PORT:'3162',
  CSP_REPORT_ONLY:trial?'1':'0',CSP_STRICT_TRIAL:trial?'1':'0'
}});
let browser;
try{
  for(let i=0;i<60;i++){
    if(await fetch(root+'/readyz').then(r=>r.ok).catch(()=>false))break;
    await delay(100);
  }
  assert.equal(app.exitCode,null);
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{});
  for(const width of [1366,966,390,320]){
    const page=await browser.newPage({viewport:{width,height:860}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.shifts=[];window.policy=[];
      document.addEventListener('securitypolicyviolation',e=>window.policy.push(e.disposition+' '+e.effectiveDirective));
      new PerformanceObserver(l=>{
        for(const e of l.getEntries())if(!e.hadRecentInput)window.shifts.push([e.startTime,e.value])
      }).observe({type:'layout-shift',buffered:true});
    });
    let bad=false,ipCalls=0,echo=0,transfers=0,partial=false;
    const ip='203.0.113.42';
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url());
      if(u.hostname==='speed.cloudflare.com'){
        transfers++;
        const headers={'access-control-allow-origin':'*','access-control-expose-headers':'cf-meta-upload-bytes','cf-meta-upload-bytes':'524288'};
        if(u.pathname==='/__up'){
          assert.equal(r.request().postDataBuffer().length,524288);
          return r.fulfill({status:partial?503:200,headers,body:''});
        }
        assert.equal(u.searchParams.get('bytes'),'1048576');
        return r.fulfill({headers,body:Buffer.alloc(1048576)});
      }
      if(u.origin!==root)return r.abort();
      if(u.pathname==='/api/identity'){
        ipCalls++;await delay(450);
        return bad?r.fulfill({body:'',status:200}):r.fulfill({json:{ip,scope:'public',family:4,city:'Kyiv',countryCode:'UA',lat:50,lon:30,ptr:'private.example',asn:64500,isp:'Test Telecom',requestHeaders:{},privacy:{reasons:[]},probes:{v4:null,v6:null}}});
      }
      if(u.pathname==='/api/echo'){echo++;await delay(60)}
      return r.continue();
    });
    const response=await page.goto(root);
    assert.equal(response.headers()['cross-origin-opener-policy'],'same-origin');
    const home=page.locator('#ns-home');
    await home.locator('.bottom span').filter({hasText:'3/3'}).waitFor();
    await page.waitForTimeout(400);
    const cls=await page.evaluate(()=>{
      let first=-Infinity,last=-Infinity,sum=0,max=0;
      for(const [t,v] of window.shifts){
        if(t-last>=1000||t-first>=5000){first=t;sum=0}
        last=t;sum+=v;max=Math.max(sum,max);
      }
      return max;
    });
    console.log(width,'CLS',cls);
    assert.ok(cls<.05);
    assert.equal(transfers,0);assert.equal(echo,4);
    await home.locator('.refresh').click();
    await home.locator('.bottom span').filter({hasText:'7/7'}).waitFor();
    assert.equal(ipCalls,1);
    const report=home.locator('.report-actions button').first();
    await report.focus();await page.keyboard.press('Enter');
    const modal=page.locator('.report-dialog');
    for(const button of await modal.locator('.segment button').all()){
      await button.click();
      assert.doesNotMatch(await modal.locator('pre').innerText(),/203\.0\.113|private\.example/);
    }
    await modal.locator('input').check();
    assert.equal(JSON.parse(await modal.locator('pre').innerText()).connection.ip,ip);
    await page.keyboard.press('Escape');
    await report.click();assert.equal(await modal.locator('input').isChecked(),false);
    await page.keyboard.press('Escape');
    for(partial of [false,true]){
      await home.locator('.express-go').click();
      await home.locator('.express small').filter({hasText:partial?/↑ —/:/↑ \d/}).waitFor();
    }
    assert.equal(transfers,4);
    assert.equal(await page.evaluate(()=>localStorage.getItem('netscope:speed-history')),null);
    bad=true;
    await home.locator('.report-actions button').last().click();
    await home.locator('[role=alert]').waitFor();
    assert.ok(await home.locator('.copy').isDisabled());
    assert.doesNotMatch(await home.innerText(),/Unexpected|203\.0\.113/);
    bad=false;await home.locator('button.action').click();
    await home.locator('.ip').filter({hasText:ip}).waitFor();
    if(width===1366){
      const trigger=page.locator('.nav-group button').nth(1);
      await trigger.focus();await page.keyboard.press('Enter');
      assert.equal(await page.locator('.nav-pop a').count(),11);
      await page.keyboard.press('Tab');await page.keyboard.press('Escape');
      assert.ok(await trigger.evaluate(e=>e===document.activeElement));
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await home.locator('a.action').press('Enter');
    await page.locator('.meter-start').waitFor();
    const policies=await page.evaluate(()=>[...new Set(window.policy)]);
    console.log('Policy events',policies);
    assert.ok(!policies.some(v=>v.startsWith('enforce')));
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{await browser?.close();app.kill()}
