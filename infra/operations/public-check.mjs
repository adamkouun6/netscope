import {lookup} from 'node:dns/promises';
export async function checkSite(fetcher=fetch,resolve=async (name)=>{await lookup(name)}){
  const origin='https://netscope.org.uk';
  const checks=[
    ['DNS + HTTPS',origin+'/readyz',async r=>r.status===200&&(await r.json()).ready===true],
    ['www','https://www.netscope.org.uk/privacy?lang=en',async r=>r.status===308&&r.headers.get('location')===origin+'/privacy?lang=en'],
    ['site',origin+'/',async r=>r.status===200&&(await r.text()).includes('NetScope')],
    ['speed',origin+'/speed',async r=>r.status===200&&(await r.text()).includes('NetScope')],
    ['analytics',origin+'/analytics/status.json',async r=>{
      const age=Date.now()-Date.parse((await r.json()).checked);
      return r.status===200&&age>=-60000&&age<36*3600000;
    }]
  ];
  return Promise.all(checks.map(async ([name,url,validate])=>{
    const start=Date.now();
    try{
      await Promise.race([resolve(new URL(url).hostname),new Promise((_,reject)=>setTimeout(()=>reject(Error('DNS timeout')),5000).unref())]);
      const r=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(9000),cache:'no-store'});
      return {name,ok:await validate(r),status:r.status,ms:Date.now()-start};
    }catch(e){return {name,ok:false,error:e.cause?.code??e.code??e.message}}
  }));
}
if(process.argv[1]?.endsWith('public-check.mjs')){
  checkSite().then(rows=>{
  console.log(JSON.stringify({checked:new Date(),rows}));
  if(rows.some(r=>!r.ok))process.exitCode=1;
  });
}
