'use client';
import {useSyncExternalStore} from 'react';
let dictionary:Record<string,string> | undefined;
let requestedLanguage='uk';
const key='netscope-language';
let language='uk';
const listeners=new Set<()=>void>();
function subscribe(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener)};
}
export async function setLanguage(next:'uk'|'en'){
  requestedLanguage=next;
  if(next==='en'&&!dictionary){
    try{ dictionary=(await import('./en.json')).default; }
    catch{ return; }
    if(requestedLanguage!==next)return;
  }
  language=next;
  document.documentElement.lang=next;

  try{localStorage.setItem(key,next)}catch{}
  listeners.forEach(listener=>listener());
}
export function restoreLanguage(){
  try{if(localStorage.getItem(key)==='en')setLanguage('en')}catch{}
}
// Next can replace the server-rendered title after the saved locale loads.
export function syncTitle(title:string){
  const apply=()=>{if(document.title!==title)document.title=title};
  apply();
  const observer=new MutationObserver(apply);
  observer.observe(document.head,{subtree:true,childList:true,characterData:true});
  return ()=>observer.disconnect();
}
export const locale=()=>language==='en'?'en-US':'uk-UA';
const identity=<T,>(value:T)=>value;
let phrases:RegExp;
const cache=new Map<string,string>();
export function translate<T>(value:T):T{
  if(!dictionary||typeof value!=='string'||!/[а-яіїєґ]/i.test(value))return value;
  const hit=cache.get(value);
  if(hit!==undefined)return hit as T;
  const text=value.trim();
  if(Object.hasOwn(dictionary,text)){
    const out=value.replace(text,()=>dictionary![text]);
    if(cache.size<2500)cache.set(value,out);
    return out as T;
  }
  if(!phrases){
    const keys=Object.keys(dictionary).sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
    phrases=new RegExp('(?<![а-яіїєґА-ЯІЇЄҐ])(?:'+keys.join('|')+')(?![а-яіїєґА-ЯІЇЄҐ])','g');
  }
  const out=value.replace(/\b(IV|III|II|I) кв\. (\d{4})/g,(_,q,y)=>'Q'+['','I','II','III','IV'].indexOf(q)+' '+y)
    .replace(phrases,match=>dictionary![match]);
  if(cache.size<2500)cache.set(value,out);
  return out as T;
}
export function useTranslator(){
  const lang=useSyncExternalStore(subscribe,()=>language,()=> 'uk');
  return lang==='en'?translate:identity;
}
