'use client';
import './globals.css';
import {localized} from '@/lib/site';

import {useEffect} from 'react';
import {Activity} from 'lucide-react';
import {restoreLanguage,setLanguage,syncTitle,translate,useTranslator} from '@/components/language';

export default function NotFound(){
  const en=useTranslator()===translate;
  const title=en?'Page not found':'Сторінку не знайдено';
  useEffect(restoreLanguage,[]);
  useEffect(()=>syncTitle(title+' · NetScope'),[title]);
  // The root not-found renders outside the (uk) and en layouts, so its <html> has no lang of its own.
  useEffect(()=>{document.documentElement.lang=en?'en':'uk'},[en]);
  return <>
    <title>{title+' · NetScope'}</title>
    <header className="site-header"><div className="header-inner">
      <a className="brand" href={localized('/',en)}><span className="brand-icon"><Activity size={23}/></span><span>Net<span>Scope</span></span></a>
      <button className="button language-switch" onClick={()=>setLanguage(en?'uk':'en')}>{en?'UA':'EN'}</button>
    </div></header>
    <main style={{maxWidth:640,margin:'10vh auto',textAlign:'center',padding:24}}>
      <strong style={{color:'var(--accent)',fontSize:'clamp(4rem,14vw,8rem)',lineHeight:1}}>404</strong>
      <h1>{title}</h1>
      <p className="muted">{en?'Check the address or choose a tool below.':'Перевірте адресу або виберіть один з інструментів.'}</p>
      <nav style={{display:'flex',flexWrap:'wrap',justifyContent:'center',gap:10,marginTop:24}}>
        <a className="button primary" href={localized('/',en)}>{en?'Home':'На головну'}</a>
        <a className="button" href={localized('/speed',en)}>{en?'Speed test':'Спідтест'}</a>
        <a className="button" href={localized('/lookup',en)}>{en?'IP lookup':'Перевірка IP'}</a>
        <a className="button" href={localized('/tools/dns',en)}>DNS</a>
        <a className="button" href={localized('/outages',en)}>{en?'Outages':'Збої'}</a>
      </nav>
    </main>
  </>;
}
