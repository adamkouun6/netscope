import {useEffect,useMemo,useRef} from 'react';
import type {SpeedProgress} from '@/lib/client';
import {locale,useTranslator} from './language';

// Speedtest Studio 3.7, design 4. Each side mirrors the same 24 cubic curves.
const strands=24;
const offset=(index:number)=>2*index/(strands-1)-1;
const randomStrand=()=>Math.floor(Math.random()*strands);

export function SpeedDial({phase,progress}:{phase:number;progress:SpeedProgress}){
  const tr=useTranslator();
  const canvas=useRef<HTMLCanvasElement>(null);
  const digits=useRef<HTMLSpanElement>(null);
  const live=useRef(progress);
  const syncDigits=useRef<(() => void) | null>(null);
  useEffect(()=>{live.current=progress;syncDigits.current?.()},[progress]);
  const lang=locale();
  const format=useMemo(()=>new Intl.NumberFormat(lang,{minimumFractionDigits:1,maximumFractionDigits:1}),[lang]);

  useEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d');
    if(!ctx)return;
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const up=phase===4;
    function updateDigits(value:number){
      const node=digits.current;
      if(!node)return;
      const text=live.current.samples.length?format.format(value):'…';
      if(node.textContent!==text)node.textContent=text;
    }
    syncDigits.current=()=>{
      if(motion.matches)updateDigits(live.current.currentMbps);
    };
    let color='';
    const pulses=Array.from({length:56},(_,i)=>({
      strand:randomStrand(),side:i%2?1:-1,t:Math.random(),speed:0.008+Math.random()*0.016,
    }));
    let frame=0,last=0,value=0,visible=true;
    const draw=(now:number)=>{
      if(!visible||document.hidden)return;
      const still=motion.matches;
      if(!still&&phase>0)frame=requestAnimationFrame(draw);
      const elapsed=now-last;
      if(last&&elapsed<15)return;
      const dt=last?Math.min(64,elapsed):0;
      last=now;
      const w=el.clientWidth,h=el.clientHeight;
      if(!w||!h)return;
      const d=Math.min(devicePixelRatio,2);
      if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){
        el.width=Math.round(w*d);el.height=Math.round(h*d);
      }
      const {currentMbps,samples}=live.current;
      const speed=phase>=3&&samples.length?Math.max(0,currentMbps):0;
      value+=(speed-value)*(still||!dt?1:1-Math.exp(-dt/115));
      updateDigits(value);
      // Compress the visual range so slower connections also show movement.
      const ratio=Math.min(1,Math.log1p(value)/Math.log1p(1000));
      ctx.setTransform(d,0,0,d,0,0);
      // Fade the previous frame to transparency, leaving the theme gradient visible.
      ctx.globalCompositeOperation='destination-out';
      const fade=still||!dt?1:1-Math.pow(.65,dt*.06);
      ctx.globalAlpha=fade;
      ctx.fillStyle='#000';
      ctx.fillRect(0,0,w,h);
      ctx.globalCompositeOperation='source-over';
      ctx.translate(w/2,h/2);
      ctx.globalAlpha=.34*fade;
      ctx.strokeStyle=color;
      ctx.beginPath();
      for(const side of [-1,1]){
        for(let i=0;i<strands;i++){
          const y=offset(i)*h;
          ctx.moveTo(side*w*.5,y*.48);
          ctx.bezierCurveTo(side*w*.28,y*.42,side*w*.14,y*.08,0,0);
        }
      }
      ctx.stroke();
      ctx.globalAlpha=1;
      if(!phase||still)return;
      ctx.fillStyle=color;
      const count=Math.floor(14+ratio*(pulses.length-14));
      for(let i=0;i<count;i++){
        const p=pulses[i];
        if(!still){
          p.t+=(up?-1:1)*p.speed*(.4+ratio*2.8)*dt*.06;
          if(p.t<0||p.t>1){
            p.t=(p.t+1)%1;
            p.strand=randomStrand();
          }
        }
        const t=p.t,u=1-t;
        const x=p.side*w*(.5*u*u*u+3*.28*u*u*t+3*.14*u*t*t);
        const y=offset(p.strand)*h*(.48*u*u*u+3*.42*u*u*t+3*.08*u*t*t);
        ctx.beginPath();
        ctx.arc(x,y,2.2+ratio*1.5,0,Math.PI*2);
        ctx.fill();
      }

    };
    function restart(){
      color=getComputedStyle(el).color;
      cancelAnimationFrame(frame);last=0;frame=requestAnimationFrame(draw);
    }
    document.addEventListener('visibilitychange',restart);
    const theme=new MutationObserver(restart);
    theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    const resize=new ResizeObserver(restart);
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;restart()});
    observer.observe(el);resize.observe(el);
    motion.addEventListener('change',restart);restart();
    return ()=>{syncDigits.current=null;document.removeEventListener('visibilitychange',restart);cancelAnimationFrame(frame);resize.disconnect();observer.disconnect();theme.disconnect();motion.removeEventListener('change',restart)};
  },[phase,format]);

  return <>
    <canvas ref={canvas} aria-hidden="true"/>
    {phase>0&&<div className="meter-live">
      <b>{tr(['','З’єднання','Пінг','↓ Завантаження','↑ Віддача'][phase])}</b>
      {phase<3?<strong>{phase===2&&progress.ping!=null?format.format(progress.ping):'···'}</strong>
        :<span className="dial-number" ref={digits}/>}
      <small>{phase===2?tr('мс'):phase>=3?tr('Мбіт/с'):' '}</small>
    </div>}
  </>;
}
