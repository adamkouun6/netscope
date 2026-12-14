import {useEffect,useRef} from 'react';

// Simplified coastlines for the decorative point cloud.
const geo=[
[-17,15,-16,25,-9,30,-6,35,11,37,10,33,20,31,24,32,33,31,40,15,45,11,51,12,49,4,42,-2,40,-12,35,-20,32,-29,24,-34,18,-34,12,-19,13,-10,9,-1,10,5,4,5,0,6,-7,4,-13,9],
[-10,36,-9,44,-2,43,-5,48,0,49,4,52,8,54,9,58,11,57,11,54,20,54,24,58,29,60,24,60,22,65,18,60,14,55,11,59,5,58,5,62,13,67,24,71,32,70,42,67,33,65,40,64,47,68,65,70,72,66,80,73,99,77,110,73,120,73,135,71,152,72,178,67,168,55,140,48,132,41,122,38,120,29,110,21,105,19,109,11,104,9,101,15,100,6,104,1,99,6,97,17,91,22,87,22,82,17,78,8,74,13,72,20,67,25,59,25,54,27,49,30,51,25,56,26,60,22,56,17,44,12,39,22,35,29,33,36,27,37,26,41,32,42,39,41,41,43,36,46,33,44,30,46,28,42,24,40,24,36,21,37,19,42,14,45,13,46,14,43,18,40,16,38,12,42,8,44,4,43,1,41,-1,38,-5,36],
[-6,50,1,51,1,53,-2,56,-1,58,-6,59,-5,55,-3,54,-5,53],[-11,51,-7,51,-6,55,-10,55],[-25,64,-15,63,-13,66,-23,67],[-54,60,-43,60,-22,70,-15,80,-42,84,-70,77,-51,70],[47,-25,50,-15,49,-12,44,-17,43,-23],[7,43,10,43,10,39,8,39],[12,38,16,38,15,36],[-80,10,-65,11,-49,1,-35,-6,-41,-20,-54,-35,-67,-53,-76,-47,-71,-20,-81,-4],[-169,65,-158,70,-143,70,-115,70,-77,72,-60,57,-54,50,-68,45,-74,40,-81,25,-87,30,-98,23,-90,16,-81,9,-91,14,-112,27,-122,37,-126,50,-139,60,-163,56],
[113,-22,115,-34,131,-31,146,-39,154,-28,146,-16,142,-11,140,-18,130,-12,120,-17],[166,-46,176,-36,178,-38,170,-46],[130,31,142,44,145,44,141,36,134,33],[108,5,117,7,119,-4,110,-5],[96,5,106,-6,114,-8,106,-8],[130,-2,143,-3,151,-10,136,-7],[119,18,124,7,126,8,122,18]
];
let cachedDots:[number,number][]|null=null;
const rad=Math.PI/180,pi=Math.PI;
function getDots(){
 if(cachedDots)return cachedDots;
 const list:[number,number][]=[];
 for(let lat=-60;lat<82;lat+=1.52){
  for(let lon=-180;lon<180;lon+=1.52/Math.cos(lat*rad)){
   if(geo.some(poly=>{
    let inside=false;
    for(let i=0,j=poly.length-2;i<poly.length;j=i,i+=2){
     if((poly[i+1]>lat)!==(poly[j+1]>lat)&&lon<(poly[j]-poly[i])*(lat-poly[i+1])/(poly[j+1]-poly[i+1])+poly[i])inside=!inside;
    }
    return inside;
   }))list.push([lon,lat]);
  }
 }
 cachedDots=list;
 return list;
}

export function HomeGlobe({lat,lon,label}:{lat?:number|null;lon?:number|null;label?:string|null}){
 const canvas=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
 const el=canvas.current!,c=el.getContext('2d')!;
 if(!c)return;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const located=lat!=null&&lon!=null&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
 let raf=0,last=-100,active=true;
function draw(now:number){
 if(!active)return;
 if(!motion.matches)raf=requestAnimationFrame(draw);
 if(now-last<38)return;
 last=now;
 const w=el.clientWidth,h=el.clientHeight,d=Math.min(devicePixelRatio,2);
 if(!w||!h)return;
 if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){el.width=Math.round(w*d);el.height=Math.round(h*d)}
 c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);
 const t=motion.matches?0:now/1000,r=Math.min(h*.425,w*.424),x=w*.51,y=h*.51,day=document.documentElement.dataset.theme!=='black';
 const mid=((located?lon!:24)+10*Math.sin(t*.22))*rad,tilt=(located?Math.max(-68,Math.min(68,lat!-12)):35)*rad;
 const blue=day?'#008b4b':'#51ef96',mint=day?'#006b44':'#b5ff80';
 function project(lon:number,lat:number){
 const a=lon*rad-mid,b=lat*rad,k=Math.cos(b)*Math.cos(a);
 return [x+r*Math.cos(b)*Math.sin(a),y-r*(Math.sin(b)*Math.cos(tilt)-k*Math.sin(tilt)),Math.sin(b)*Math.sin(tilt)+k*Math.cos(tilt)];
 }
 function circle(px:number,py:number,s:number,fill:string|CanvasGradient|null,border?:string){
 c.beginPath();c.arc(px,py,s,0,pi*2);if(fill){c.fillStyle=fill;c.fill()}if(border){c.strokeStyle=border;c.stroke()}
 }
 const halo=c.createRadialGradient(x,y,r*.7,x,y,r*1.45);
 halo.addColorStop(0,'#418aff00');halo.addColorStop(.38,day?'#21cd7537':'#0fde733f');halo.addColorStop(1,'#246afa00');
 circle(x,y,r*1.45,halo);
 c.lineWidth=.8;
 for(let j=0;j<18;j++){
 c.beginPath();
 for(let i=0;i<=w;i+=3)c.lineTo(i,y+r*(.29+.16*Math.sin(i/w*12+t*.6+j*.1)+.19*Math.sin(i/w*8-t*.4-j*.06)+.009*j));
 c.strokeStyle=blue+'28';c.stroke();
 }
 for(const k of [1.1,1.19])circle(x,y,r*k,null,blue+'28');
 const sphere=c.createRadialGradient(x-r*.36,y-r*.52,0,x,y,r);
 sphere.addColorStop(0,day?'#f9fffb':'#126239');sphere.addColorStop(.86,day?'#caf5dc':'#032418');sphere.addColorStop(1,day?'#88dfa9':'#08663b');
 circle(x,y,r,sphere,blue+'bb');
 c.strokeStyle=blue+'2a';c.lineWidth=.65;
 for(let k=0;k<2;k++)for(let i=-180;i<180;i+=15){
 if(k&&Math.abs(i)>75)continue;
 c.beginPath();let pen=false;
 for(let j=-180;j<=180;j+=3){
 if(!k&&Math.abs(j)>90)continue;
 const [a,b,z]=k?project(j,i):project(i,j);
 if(z>0){if(pen)c.lineTo(a,b);else c.moveTo(a,b)}pen=z>0;
 }
 c.stroke();
 }
 c.fillStyle=day?'#079657':'#67fa9c';c.beginPath();
 for(const dot of getDots()){
 const [a,b,z]=project(...dot);if(z<.04)continue;
 const size=r*.0089*Math.sqrt(z);
 c.moveTo(a+size,b);c.arc(a,b,size,0,pi*2);
 }
 c.fill();
 if(!located)return;
 const [kx,ky]=project(lon!,lat!);
 // Illustrative arcs only. No routing data is collected.
 [[-.1,51.5],[-17,15],[77,28],[55,25],[18,-33],[-22,65],[92,55]].forEach(([lon,lat],i)=>{
 const [bx,by,z]=project(lon,lat);if(z<=0||Math.hypot(kx-bx,ky-by)<25)return;
 const cx=(kx+bx)/2+(bx<kx?-1:1)*r*.19,cy=Math.max(8,Math.min(ky,by)-r*(.19+.034*i));
 c.strokeStyle=day?'#009d59b0':'#b2ffd7bd';c.lineWidth=1.1;
 c.beginPath();c.moveTo(kx,ky);c.quadraticCurveTo(cx,cy,bx,by);c.stroke();
 circle(bx,by,2.5,blue);
 const f=(t/(2.1+i*.18)+i*.27)%1,u=1-f;
 c.shadowColor=blue;c.shadowBlur=7;circle(u*u*kx+2*f*u*cx+f*f*bx,u*u*ky+2*f*u*cy+f*f*by,2.3,day?'#006237':'#eaffff');c.shadowBlur=0;
 });
 const wave=t*.66%1;c.globalAlpha=1-wave;circle(kx,ky,8+wave*16,null,mint);c.globalAlpha=1;
 circle(kx,ky,9,mint+'48');circle(kx,ky,5,mint,day?'#fff':'#ddffff');
 if(!label)return;
 const text=label.length>18?label.slice(0,16)+'…':label;
 c.font='600 12px Segoe UI,sans-serif';const width=c.measureText(text).width+20;
 c.fillStyle=day?'#083e2a':'#f1faff';c.beginPath();c.roundRect(kx-width/2,ky-37,width,23,9);c.fill();
 c.font='600 12px Segoe UI, sans-serif';c.textAlign='center';c.fillStyle=day?'#fff':'#13294b';c.fillText(text,kx,ky-21);
}
function redraw(){last=-100;cancelAnimationFrame(raf);raf=requestAnimationFrame(draw)}
const resize=new ResizeObserver(redraw);resize.observe(el);
const view=new IntersectionObserver(([e])=>{active=e.isIntersecting;redraw()});view.observe(el);
motion.addEventListener('change',redraw);

 const theme=new MutationObserver(redraw);
 theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 return ()=>{resize.disconnect();view.disconnect();theme.disconnect();motion.removeEventListener('change',redraw);cancelAnimationFrame(raf)};
 },[lat,lon,label]);
 return <canvas ref={canvas} className="world" aria-hidden="true"/>;
}
export default HomeGlobe;
