import {cities} from './service-data';
import type {Identity,SpeedResult} from './contracts';
import type {Sample,Mode} from './analytics';
import {minimumTests} from './analytics';

const aliases:Record<string,string>={
 Вінниця:'vinnytsia vinnitsa',Дніпро:'dnipro dnepr dnepropetrovsk dnipropetrovsk',Донецьк:'donetsk',Житомир:'zhytomyr zhitomir',Запоріжжя:'zaporizhzhia zaporozhye','Івано-Франківськ':'ivano-frankivsk',Київ:'kyiv kiev','Кривий Ріг':'kryvyi-rih krivoy-rog',Кропивницький:'kropyvnytskyi',Луганськ:'luhansk lugansk',Луцьк:'lutsk',Львів:'lviv lvov',Маріуполь:'mariupol',Миколаїв:'mykolaiv nikolaev',Одеса:'odesa odessa',Полтава:'poltava',Рівне:'rivne',Севастополь:'sevastopol',Сімферополь:'simferopol',Суми:'sumy',Тернопіль:'ternopil',Ужгород:'uzhhorod uzhgorod',Харків:'kharkiv kharkov',Херсон:'kherson',Хмельницький:'khmelnytskyi',Черкаси:'cherkasy',Чернівці:'chernivtsi',Чернігів:'chernihiv'
};
const codes='05 12 14 18 23 26 30 12 35 09 07 46 14 48 51 53 56 40 43 59 61 21 63 65 68 71 77 74'.split(' ');
export const regionOf:Record<string,string>=Object.fromEntries(Object.keys(aliases).map((k,i)=>[k,'UA-'+codes[i]]));
export function detectCity(profile:Identity|null){
  if(profile?.countryCode!=='UA'||!profile.city)return '';
  const key=profile.city.toLowerCase().replaceAll(' ','-');
  return Object.keys(aliases).find(c=>c.toLowerCase().replaceAll(' ','-')===key||aliases[c].split(' ').includes(key))??'';
}
export function nearest(profile:Identity|null){
  if(profile?.countryCode!=='UA'||profile.lon==null||profile.lat==null)return '';
  const {lat,lon}=profile;
  let best='',distance=25;
  for(const [name,[x,y]] of Object.entries(cities)){
    const km=111.2*Math.hypot(lat-y,(lon-x)*Math.cos(lat*Math.PI/180));
    if(km<distance){best=name;distance=km}
  }
  return best;
}
export function compare(speed:SpeedResult|null,place:Sample|undefined,mode:Mode,index:1|2){
  const ref=place?.[mode];
  if(!ref||ref[0]<minimumTests||ref[index]<=0||!speed?.external)return null;
  const measured=index===1?speed.download:speed.upload;
  return Number.isFinite(measured)&&measured>=0?Math.round(1000*(measured/ref[index]-1))/10:null;
}
export function quarterLabel(key:string){
  const [year,q]=key.split('-Q');
  return ['','I','II','III','IV'][Number(q)]+' кв. '+year;
}

