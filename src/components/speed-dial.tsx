import {useEffect,useRef} from 'react';
import type {SpeedProgress} from '@/lib/client';
import {locale} from './language';

export function SpeedDial({phase,progress}:{phase:number;progress:SpeedProgress}){
 const canvas=useRef<HTMLCanvasElement>(null);
 const digits=useRef<HTMLSpanElement>(null);
 const live=useRef(progress);
 useEffect(()=>{live.current=progress},[progress]);
 useEffect(()=>{
   const el=canvas.current!,ctx=el.getContext('2d')!;
   const motion=matchMedia('(prefers-reduced-motion: reduce)');
   let frame=0,last=0,value=0,limit=10,visible=true;
   const labels=new Intl.NumberFormat(locale(),{maximumFractionDigits:1,minimumFractionDigits:1});
   const draw=(now:number)=>{
     if(!visible)return;
     const idle=phase===0,up=phase===4,staticView=motion.matches;
     if(!staticView||phase>=3)frame=requestAnimationFrame(draw);
     const elapsed=now-last;
     if(elapsed<(staticView?180:idle?40:30))return;
     last=now;
     const w=el.clientWidth,h=el.clientHeight;
     if(!w||!h)return;
     const d=Math.min(devicePixelRatio,2);
     if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){
       el.width=Math.round(w*d);el.height=Math.round(h*d);
       ctx.setTransform(d,0,0,d,0,0);
     }
     const dark=document.documentElement.dataset.theme==='black';
     const col=up?(dark?'#b39aff':'#7545ce'):phase===3?(dark?'#31e6c3':'#008871'):(dark?'#52ef91':'#008545');
     const c=ctx,x=w/2,y=h/2,r=Math.min(121,w/2-36,h/2-39),pi=Math.PI,a=staticView?0:now/1000;
     c.clearRect(0,0,w,h);
     function arc(radius:number,from:number,to:number,width:number,color:string|CanvasGradient,alpha=1){
       c.globalAlpha=alpha;c.beginPath();c.arc(x,y,radius,from,to);c.lineWidth=width;c.strokeStyle=color;c.lineCap='round';c.stroke();c.globalAlpha=1;
     }
     const fade=c.createLinearGradient(0,0,w,0);
     fade.addColorStop(0,col+'30');fade.addColorStop(.19,col);fade.addColorStop(.5,col+'00');fade.addColorStop(.81,col);fade.addColorStop(1,col+'30');
     c.strokeStyle=fade;c.lineWidth=1;
     for(let i=0;i<22;i++){
       c.beginPath();
       for(let j=0;j<=w+4;j+=4){
         const k=j/w,z=Math.abs(j-x);
         const wave=.73*Math.sin(11*k+.067*i+a*.46)+.39*Math.sin(19*k-i*.09-a*.55)+.023*(i-11);
         c.lineTo(j,y+wave*58*Math.min(1,w/590));
       }
       c.globalAlpha=.21;c.stroke();
     }
     c.globalAlpha=1;
     c.fillStyle=dark?'#111111':'#f8fcfa';
     c.beginPath();c.arc(x,y,r-2,0,2*pi);c.fill();
     const grad=c.createLinearGradient(x-r,y+r,x+r,y-r);
     grad.addColorStop(0,dark?(up?'#8052de':'#0daa60'):up?'#6663fa':'#00683a');grad.addColorStop(.6,col);grad.addColorStop(1,dark?(phase<3?'#beff89':up?'#dfbaff':'#91ffe3'):up?'#e594ff':'#34cf75');
     if(phase<3){
       arc(r+22,0,pi*2,1,col,.16);
       arc(r+10+Math.sin(a*2)*3,0,pi*2,1.2,col,.32);
       arc(r,0,pi*2,3,grad,idle?1:.25);
       c.shadowColor=col;c.shadowBlur=15;
       arc(r,a*1.5,a*1.5+(idle?.5:2),4,grad);
       arc(r,a*1.5,a*1.5+.001,8,col);
       c.shadowBlur=0;
       return;
     }
     const {currentMbps,samples}=live.current;
     value+=(currentMbps-value)*(staticView?1:1-Math.exp(-elapsed/115));
     if(digits.current)digits.current.textContent=samples.length?labels.format(value):'…';
     limit=Math.max(limit,[10,50,100,250,500,1000,2500,5000,10000].find(x=>x>=currentMbps)??Math.ceil(currentMbps/5000)*5000);
     const angle=(f:number)=>pi*(.75+1.5*f);
     arc(r,angle(0),angle(1),9,dark?'#363636':'#d8ebe0');
     for(let j=0;j<=60;j++){
       const theta=angle(j/60),big=j%12===0;
       c.strokeStyle=dark?'#cccccc':'#436151';c.globalAlpha=big?.9:.42;c.lineWidth=big?2:1;c.beginPath();
       for(const rad of [r+9,r+(big?17:13)])c.lineTo(x+rad*Math.cos(theta),y+rad*Math.sin(theta));
       c.stroke();c.globalAlpha=1;
       if(big){c.font='12px Segoe UI,sans-serif';c.textAlign='center';c.fillStyle=c.strokeStyle;
         c.fillText(String(j/60*limit),x+(r+29)*Math.cos(theta),y+(r+29)*Math.sin(theta)+4)}
     }
     const tip=angle(value/limit);
     c.shadowColor=col;c.shadowBlur=12;
     arc(r,angle(0),tip,9,grad);arc(r,tip,tip+.001,12,col);c.shadowBlur=0;
     arc(r,tip,tip+.001,6,dark?'#111111':'#fff');
     const base=y+r*.79;
     c.beginPath();c.moveTo(x-r*.55,base);
     samples.forEach((v,i)=>c.lineTo(x-r*.55+r*1.1*(i+1)/samples.length,base-v/limit*r*.28));
     c.strokeStyle=col;c.lineWidth=2;c.stroke();
     c.lineTo(x+r*.55,base);c.fillStyle=col+'25';c.fill();
   };
   function restart(){cancelAnimationFrame(frame);last=-500;frame=requestAnimationFrame(draw)}
   const resize=new ResizeObserver(restart),theme=new MutationObserver(restart);
   const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;restart()});
   observer.observe(el);resize.observe(el);theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','lang']});
   motion.addEventListener('change',restart);restart();
   return ()=>{cancelAnimationFrame(frame);resize.disconnect();observer.disconnect();theme.disconnect();motion.removeEventListener('change',restart)};
 },[phase]);
 return <><canvas ref={canvas} aria-hidden="true"/>{phase>=3&&<span className="dial-number" ref={digits}/>}</>;
}
