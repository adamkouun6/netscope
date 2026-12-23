import {test} from 'node:test';
import assert from 'node:assert/strict';
import {run} from '../infra/uptime/worker.mjs';

function setup(){
  const kv=new Map<string,string>(),sent:string[]=[];
  const site={down:false,flaky:0,telegram:200,providers:'Україна'};
  let puts=0;
  const now=()=>new Date().toISOString();
  const env={TELEGRAM_BOT_TOKEN:'secret-token',TELEGRAM_CHAT_ID:'1',STATE:{
    get:async(k:string)=>JSON.parse(kv.get(k)??'null'),put:async(k:string,v:string)=>{puts++;kv.set(k,v)}}};
  const fetcher=async(url:string,init:{body?:string})=>{
    const u=new URL(url);
    if(u.hostname==='api.telegram.org'){if(site.telegram===200)sent.push(JSON.parse(init.body!).text);return new Response('{}',{status:site.telegram})}
    if(site.down)throw new TypeError('refused');
    if(site.flaky>0){site.flaky--;return new Response('',{status:502})}
    if(u.hostname.startsWith('www'))return new Response(null,{status:308,headers:{location:'https://netscope.org.uk/privacy?lang=en'}});
    if(u.pathname==='/readyz')return Response.json({ready:true});
    if(u.pathname.endsWith('status.json'))return Response.json({checked:now(),providers:site.providers});
    if(u.pathname.endsWith('bundle.json'))return Response.json({manifest:btoa(JSON.stringify({generatedAt:now()}))});
    return new Response('NetScope');
  };
  const go=(at:number,weekly=false)=>run(env,{now:at,weekly,fetcher,wait:async()=>{}} as never);
  return {site,sent,go,puts:()=>puts};
}
const min=60000;

test('uptime monitor reports an outage once, reminds after six hours and reports recovery',async()=>{
  const {site,sent,go,puts}=setup();
  await go(0);assert.equal(sent.length,0);assert.equal(puts(),0);
  site.down=true;
  await go(2*min);assert.equal(sent.length,1);assert.match(sent[0],/🔴 NetScope: збій\n• Сервер/);
  await go(4*min);assert.equal(sent.length,1);
  await go(363*min);assert.equal(sent.length,2);assert.match(sent[1],/збій триває/);
  site.down=false;
  await go(365*min);assert.equal(sent.length,3);assert.match(sent[2],/🟢.*\n• Сервер \(тривало 6 год 3 хв\)/);
  await go(367*min);assert.equal(sent.length,3);
});
test('uptime monitor ignores a single failure and separates data problems',async()=>{
  const {site,sent,go}=setup();
  site.flaky=3;await go(0);assert.equal(sent.length,0);
  site.providers='попередній зріз (HTTP 403)';
  await go(2*min);assert.match(sent[0],/🟡.*\n• Дані провайдерів: показано старі дані, HTTP 403/);
  await go(5000*min);assert.equal(sent.length,1);
  await go(5002*min,true);assert.match(sent[1],/Відкриті проблеми: Дані провайдерів/);
});
test('uptime monitor retries an undelivered alert and never exposes the token',async()=>{
  const {site,sent,go,puts}=setup();
  site.down=true;site.telegram=500;
  await assert.rejects(go(0),(e:Error)=>e.message==='Telegram: 500');assert.equal(puts(),0);
  site.telegram=200;await go(2*min);assert.equal(sent.length,1);
});
