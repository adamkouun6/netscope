'use client';
import {createContext,createElement,useContext,useSyncExternalStore,type ReactNode} from 'react';
import dictionaryData from './en.json';
import {localized} from '@/lib/site';
const dictionary:Record<string,string>=dictionaryData;
const Context=createContext('uk');
export function EnglishLocale({children}:{children:ReactNode}){
  return createElement(Context.Provider,{value:'en'},children)
}
function current(){return typeof location!=='undefined'&&/^\/en(?:\/|$)/.test(location.pathname)?'en':'uk'}
function subscribe(listener:()=>void){
  window.addEventListener('popstate',listener);
  window.addEventListener('ns-language',listener);
  return ()=>{window.removeEventListener('popstate',listener);window.removeEventListener('ns-language',listener)}
}
export function setLanguage(next:'uk'|'en'){
  const path=localized(location.pathname,next==='en');
  history.pushState(history.state,'',path+location.search+location.hash);
  restoreLanguage();
}
export function restoreLanguage(){
  document.documentElement.lang=current();
  window.dispatchEvent(new Event('ns-language'));
}
// Next can replace the server-rendered title after the saved locale loads.
export function syncTitle(title:string){
  const apply=()=>{if(document.title!==title)document.title=title};
  apply();
  const observer=new MutationObserver(apply);
  observer.observe(document.head,{subtree:true,childList:true,characterData:true});
  return ()=>observer.disconnect();
}
// Browser only: on the server there is no address, so server-rendered text must use useLocale.
export const locale=()=>current()==='en'?'en-US':'uk-UA';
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
  const initial=useContext(Context);
  const lang=useSyncExternalStore(subscribe,current,()=>initial);
  return lang==='en'?translate:identity;
}
export function useLocale(){
  return useTranslator()===translate?'en-US':'uk-UA';
}
