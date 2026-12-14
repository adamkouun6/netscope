// Run after npm run build. Each check starts an isolated local-only server.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
for(const mode of ['public','local','admin']){
  const temp=createServer();
  temp.listen(0,'127.0.0.1');
  await once(temp,'listening');
  const port=temp.address().port;
  temp.close();await once(temp,'close');
  const child=spawn(process.execPath,['server.mjs'],{
    env:{...process.env,GEO_MONITOR:'0',METRICS_HOST:'',NET_SCOPE_MODE:mode,BIND_HOST:'127.0.0.1',PORT:String(port),ANALYTICS_UPDATE:'0',LOCAL_LAB:'1',TRUST_PRIVATE_EDGE:'0',REDIS_URL:'',CACHE_REDIS_URL:''},
    stdio:'inherit',windowsHide:true
  });
  const origin='http://127.0.0.1:'+port;
  async function get(route){return fetch(origin+'/api/'+route,{headers:{'x-lab':'1'},signal:AbortSignal.timeout(4000)})}
  try{
    let info;
    for(let i=0;i<80&&!info;i++){
      await delay(125);
      if(child.exitCode!==null)throw Error('server exited');
      info=await get('features').then(r=>r.json()).catch(()=>null);
    }
    assert.equal(info?.mode,mode);
    for(const path of ['/healthz','/readyz'])assert.equal((await fetch(origin+path)).status,200);
    assert.equal((await get('system-status')).status,mode==='admin'?200:404);
    for(const path of ['/privacy','/terms']){
      assert.match(await (await fetch(origin+path)).text(),/lang="uk"/);
      assert.match(await (await fetch(origin+path+'?lang=en')).text(),/lang="en"/);
    }
    const missing=await fetch(origin+'/missing-page');
    assert.equal(missing.status,404);
    assert.match(await missing.text(),/Сторінку не знайдено/);
    for(const tool of ['speed-session','download','upload']){
      const res=await fetch(origin+'/api/'+tool,{
        method:tool==='download'?'GET':'POST',headers:{origin,'x-netscope-lab':'1'}
      });
      assert.equal(res.status,mode==='public'?404:tool==='speed-session'?200:400);
    }
    const home=await fetch(origin);
    assert.match(home.headers.get('content-security-policy')||'',/script-src 'self' 'sha256-/);
    assert.equal((await get('speed-community')).headers.get('cache-control')?.includes('s-maxage'),true);
    const config=await (await get('speed-config')).json();
    assert.equal(config.engine,3);
    assert.equal(config.nodes.some(n=>n.id==='local'),mode!=='public');
    const lab=await get('local-lab');
    assert.equal(lab.status,mode==='public'?404:200);
    if(mode!=='public'){
      const body=await lab.json();
      assert.equal(body.nodes.length,4);
      if(mode==='local')assert.deepEqual(body.applications,[]);
    }
    for(const path of ['city-reports','speed-community']){
      assert.equal((await get(path)).status,200);
    }
    console.log(mode,'passed');
  }finally{
    if(child.exitCode===null){
      const done=once(child,'exit');
      child.kill();
      await done;
    }
  }
}
