import {useEffect,useRef} from 'react';
import world from '@/lib/world.json';
import centers from '@/lib/centers.json';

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

// Convert the atlas polygons back to longitude and latitude. Small island
// markers use SVG arcs instead of boundaries and keep the city pin alone.
function countryRings(code:string){
 const path=world.find(country=>country.id===code)?.d;
 if(!path||path.includes('a'))return [];
 return path.split('Z').filter(Boolean).map(ring=>ring.slice(1).split('L').map(point=>{
   const [x,y]=point.split(' ').map(Number);
   return [x*.36-180,86-y/3.5] as const;
 }));
}

type GlobeProps={lat?:number|null;lon?:number|null;label?:string|null;countryCode?:string|null};
export function HomeGlobe({lat:cityLat,lon:cityLon,label,countryCode}:GlobeProps){
 const canvas=useRef<HTMLCanvasElement>(null);
 const entered=useRef<number|null>(null);
 const focusAt=useRef<number|null>(null);
 const ping=useRef<HTMLSpanElement>(null);
 useEffect(()=>{
 const el=canvas.current!,c=el.getContext('2d')!;
 if(!c)return;
 const pin=ping.current;
 if(pin)pin.hidden=true;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const code=countryCode?.toUpperCase()??'';
 const center=Object.hasOwn(centers,code)?centers[code as keyof typeof centers]:undefined;
 const city=cityLat!=null&&cityLon!=null&&Math.abs(cityLat)<=90&&Math.abs(cityLon)<=180;
 const lat=city?cityLat:center?.[0],lon=city?cityLon:center?.[1];
 const located=lat!=null&&lon!=null;
 const rings=located?countryRings(code):[];
 // Measure the country in the final orthographic view, including the city pin.
 let left=0,right=0,top=0,bottom=0;
 for(const ring of rings)for(const [lng,latitude] of ring){
   const a=(lng-lon!)*rad,b=latitude*rad,p=lat!*rad;
   const k=Math.cos(b)*Math.cos(a);
   if(Math.sin(b)*Math.sin(p)+k*Math.cos(p)<=0)continue;
   const u=Math.cos(b)*Math.sin(a),v=k*Math.sin(p)-Math.sin(b)*Math.cos(p);
   left=Math.min(left,u);right=Math.max(right,u);
   top=Math.min(top,v);bottom=Math.max(bottom,v);
 }
 const start=entered.current??=performance.now();
 if(located)focusAt.current??=Math.max(start+600,performance.now()+160);
 const zoomStart=focusAt.current??Infinity;
 let raf=0,last=-100,active=true;

function draw(now:number){
 if(!active||document.hidden)return;
 const moving=located&&!motion.matches&&now<zoomStart+840;
 if(moving){
   raf=requestAnimationFrame(draw);
   if(now-last<30)return;
 }
 last=now;
 const w=el.clientWidth,h=el.clientHeight,d=Math.min(devicePixelRatio,2);
 if(!w||!h)return;
 if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){el.width=Math.round(w*d);el.height=Math.round(h*d)}
 c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);
 const progress=!located?0:motion.matches?1:Math.max(0,Math.min(1,(now-zoomStart)/840));
 const focus=progress*progress*(3-2*progress);
 const t=motion.matches?0:(now-start)/1000,day=document.documentElement.dataset.theme!=='black';
 const base=Math.min(h*.425,w*.424);
 const target=rings.length?Math.min(w*.82/(right-left),h*.86/(bottom-top),base*36):base*8;
 const r=base*Math.pow(Math.max(1.05,target/base),focus);
 const x=w*.51-r*focus*(left+right)/2,y=h*.51-r*focus*(top+bottom)/2;
 const mid=((located?lon!:24)+10*Math.sin(t*.22)*(1-focus))*rad;
 const initialTilt=located?Math.max(-68,Math.min(68,lat!-12)):35;
 const tilt=(initialTilt+((lat??initialTilt)-initialTilt)*focus)*rad;
 const blue=day?'#008b4b':'#51ef96',mint=day?'#006b44':'#b5ff80';
 function project(lon:number,lat:number){
 const a=lon*rad-mid,b=lat*rad,k=Math.cos(b)*Math.cos(a);
 return [x+r*Math.cos(b)*Math.sin(a),y-r*(Math.sin(b)*Math.cos(tilt)-k*Math.sin(tilt)),Math.sin(b)*Math.sin(tilt)+k*Math.cos(tilt)];
 }
 function circle(px:number,py:number,s:number,fill:string|CanvasGradient|null,border?:string){
 c.beginPath();c.arc(px,py,s,0,pi*2);if(fill){c.fillStyle=fill;c.fill()}if(border){c.strokeStyle=border;c.stroke()}
 }
 c.lineWidth=.8;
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
 const size=Math.min(2.6,r*.0089/(1+1.6*focus))*Math.sqrt(z);
 if(a < -size||a>w+size||b < -size||b>h+size)continue;
 c.moveTo(a+size,b);c.arc(a,b,size,0,pi*2);
 }
 c.fill();
 if(pin)pin.hidden=true;
 if(!located)return;

 if(focus>0){
   c.globalAlpha=focus;
   c.fillStyle=blue+'35';c.strokeStyle=blue;c.lineWidth=1.5;
   for(const ring of rings){
     const points=ring.map(([lng,latitude])=>project(lng,latitude));
     if(points.some(([, ,z])=>z<=0))continue;
     c.beginPath();
     for(const [a,b] of points)c.lineTo(a,b);
     c.closePath();c.fill();c.stroke();
   }
 }
 const [kx,ky,kz]=project(lon!,lat!);
 // Ripples are a CSS overlay, so the canvas never redraws for them.
 if(pin&&kz>0){pin.hidden=false;pin.style.transform=`translate(${kx}px,${ky}px)`;pin.style.color=mint}
 // Illustrative arcs only. No routing data is collected.
 c.globalAlpha=1-focus;
 if(focus<1)[[-.1,51.5],[-17,15],[77,28],[55,25],[18,-33],[-22,65],[92,55]].forEach(([lon,lat],i)=>{
 const [bx,by,z]=project(lon,lat);if(z<=0||Math.hypot(kx-bx,ky-by)<25)return;
 const cx=(kx+bx)/2+(bx<kx?-1:1)*r*.19,cy=Math.max(8,Math.min(ky,by)-r*(.19+.034*i));
 c.strokeStyle=day?'#009d59b0':'#b2ffd7bd';c.lineWidth=1.1;
 c.beginPath();c.moveTo(kx,ky);c.quadraticCurveTo(cx,cy,bx,by);c.stroke();
 circle(bx,by,2.5,blue);
 const f=(t/(2.1+i*.18)+i*.27)%1,u=1-f;
 circle(u*u*kx+2*f*u*cx+f*f*bx,u*u*ky+2*f*u*cy+f*f*by,2.3,day?'#006237':'#eaffff');
 });
 c.globalAlpha=1;
 circle(kx,ky,9,mint+'48');circle(kx,ky,5,mint,day?'#fff':'#ddffff');
 if(!label||!city)return;
 c.font='600 12px Segoe UI,sans-serif';
 const width=Math.min(w-16,c.measureText(label).width+20);
 const tx=Math.max(width/2+8,Math.min(w-width/2-8,kx)),ty=ky<43?ky+14:ky-37;
 c.fillStyle=day?'#083e2a':'#f1faff';c.beginPath();c.roundRect(tx-width/2,ty,width,23,9);c.fill();
 c.textAlign='center';c.fillStyle=day?'#fff':'#13294b';c.fillText(label,tx,ty+16,width-20);
}
function redraw(){last=-100;cancelAnimationFrame(raf);raf=requestAnimationFrame(draw)}
document.addEventListener("visibilitychange",redraw);
const resize=new ResizeObserver(redraw);resize.observe(el);
const view=new IntersectionObserver(([e])=>{active=e.isIntersecting;redraw()});view.observe(el);
motion.addEventListener('change',redraw);

 const theme=new MutationObserver(redraw);
 theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 return ()=>{document.removeEventListener("visibilitychange",redraw);resize.disconnect();view.disconnect();theme.disconnect();motion.removeEventListener('change',redraw);cancelAnimationFrame(raf)};
 },[cityLat,cityLon,label,countryCode]);
 return <><canvas ref={canvas} className="world" aria-hidden="true"/><span ref={ping} className="globe-ping" aria-hidden="true" hidden><i/><i/></span></>;
}
export default HomeGlobe;
