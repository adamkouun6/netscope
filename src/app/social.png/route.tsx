import {ImageResponse} from 'next/og';
export const dynamic='force-static';
export function GET(){
 return new ImageResponse(
  <div style={{width:'100%',height:'100%',display:'flex',flexDirection:'column',justifyContent:'center',padding:92,background:'#102338',color:'white'}}>
   <svg width="1016" height="180" viewBox="0 0 1016 180">
    <path d="M0 100H125L165 35L228 159L290 10L353 100H1016" fill="none" stroke="#5ce1cd" strokeWidth="13" strokeLinejoin="round"/>
   </svg>
   <div style={{display:'flex',fontSize:144,fontWeight:700,letterSpacing:-6}}>Net<span style={{color:'#5ce1cd'}}>Scope</span></div>
   <div style={{fontSize:38,color:'#c4d6ef',letterSpacing:6}}>IP   /   DNS   /   SPEED TEST   /   STATUS</div>
  </div>,{width:1200,height:630});
}
