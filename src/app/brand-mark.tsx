// Shared square brand mark for generated app icons (apple-icon, manifest icons).
export function BrandMark({size}:{size:number}){
 const stroke=Math.round(size*0.085);
 return <div style={{width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center',background:'linear-gradient(135deg,#081512 0%,#0f2922 60%,#133329 100%)'}}>
  <svg width={size*0.7} height={size*0.7} viewBox="0 0 24 24">
   <path d="M22 12h-4l-3 9L9 3l-3 9H2" fill="none" stroke="#5aef97" strokeWidth={stroke*24/(size*0.7)} strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
 </div>;
}
