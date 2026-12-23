import {localized} from '@/lib/site';
import {useEffect,useRef,useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {useTranslator,translate} from './language';
import {pathFor} from '@/lib/site';
import {menu,modes,calculators,toolAvailable,type ToolFeatures} from './topics';

const sections=[
  [['monitor','Стабільність'],['outages','Збої сервісів'],['tools/privacy','Приватність і VPN'],['lookup','Перевірка IP та сайту']],
  menu.map(([key,label])=>['analytics/'+key,label]),
  [...modes.filter(m=>m.id!=='privacy').map(m=>['tools/'+m.id,m.label]),...calculators.map(m=>['calc/'+m.id,m.label])]
];
export function TopNavigation({current,features,follow}:{current:string;features:ToolFeatures;follow:(e:React.MouseEvent<HTMLAnchorElement>,path:string)=>void}){
  const tr=useTranslator();
  const [open,set]=useState(-1);
  const root=useRef<HTMLElement>(null);
  useEffect(()=>{
    function close(e:Event){if(!root.current?.contains(e.target as Node))set(-1)}
    document.addEventListener('pointerdown',close);
    document.addEventListener('focusin',close);
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('focusin',close)};
  },[]);
  function link([key,label]:string[]){
    return <a key={key} className="top-nav-link" aria-current={current===key?'page':undefined}
      href={localized(pathFor(key),tr===translate)} onClick={e=>{set(-1);follow(e,key)}}>{tr(label)}</a>
  }
  return <nav ref={root} className="top-nav" aria-label={tr('Швидкі розділи')} onKeyDown={e=>{
    if(e.key==='Escape'&&open>=0){root.current?.querySelectorAll('button')[open].focus();set(-1)}
  }}>
    {link(['speed','Спідтест'])}{link(['overview','Мій IP'])}
    {['Стан мережі','Аналітика','Для фахівців'].map((title,i)=><div className="nav-group" key={title}>
      <button className="top-nav-link" aria-expanded={open===i} onClick={()=>set(open===i?-1:i)}>{tr(title)}<ChevronDown size={14}/></button>
      {open===i&&<div className={'nav-pop '+(i===1?'wide':'')}>{sections[i].filter(([key])=>!key.startsWith('tools/')||toolAvailable(key.slice(6),features)).map(link)}</div>}
    </div>)}
  </nav>
}
