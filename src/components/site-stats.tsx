'use client';
import {useEffect} from 'react';
import {whenIdle} from '@/lib/measuring';

// Self-hosted Umami, served same-origin through the gateway (/_m/*): no cookies,
// no third-party host, no extra TLS connection. The script is added only after the
// page has loaded and the browser is idle, and every send waits until no speed test,
// server pick or stability monitor is running, so it never shares the line with a measurement.
const website=process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID;
const domains=process.env.NEXT_PUBLIC_UMAMI_DOMAINS;
const hook='__netscopeStats';

export function SiteStats(){
  useEffect(()=>{
    if(!website||document.querySelector('script[data-website-id]'))return;
    (window as unknown as Record<string,unknown>)[hook]=(_type:string,payload:unknown)=>whenIdle().then(()=>payload);
    let timer:ReturnType<typeof setTimeout>|undefined,idle:number|undefined;
    const add=()=>{
      const script=document.createElement('script');
      script.defer=true;
      script.src='/_m/s.js';
      script.dataset.websiteId=website;
      script.dataset.beforeSend=hook;
      script.dataset.excludeSearch='true';
      script.dataset.excludeHash='true';
      if(domains)script.dataset.domains=domains;
      document.head.appendChild(script);
    };
    const schedule=()=>{
      if('requestIdleCallback' in window)idle=requestIdleCallback(add,{timeout:4000});
      else timer=setTimeout(add,1500);
    };
    if(document.readyState==='complete')schedule();
    else window.addEventListener('load',schedule,{once:true});
    return ()=>{
      window.removeEventListener('load',schedule);
      if(idle!==undefined)cancelIdleCallback(idle);
      clearTimeout(timer);
    };
  },[]);
  return null;
}
