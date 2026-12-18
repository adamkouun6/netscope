import {ImageResponse} from 'next/og';
import {BrandMark} from './brand-mark';
export const contentType='image/png';
export const dynamic='force-static';
export function generateImageMetadata(){
 return [192,512].map(px=>({id:String(px),size:{width:px,height:px},contentType}));
}
export default async function Icon({id}:{id:Promise<string>|string}){
 const px=Number(await id);
 return new ImageResponse(<BrandMark size={px}/>,{width:px,height:px});
}
