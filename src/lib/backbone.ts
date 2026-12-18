import ids from './geant-lines.json';

export const geantIds=ids;
export type RouteInfo={id:string;a:string;b:string;capacity:number|null;state:string;count:number;active:number;load:string|null;peak?:string|null;rtt?:number|null;updated?:string};
export type NetworkView={checked:number;lines:RouteInfo[];generated?:string};
export const uaCities:Record<string,[string,string,number,number]>={
 KIV:['Київ','Kyiv',30.52,50.45],LVI:['Львів','Lviv',24.03,49.84],
 ODS:['Одеса','Odesa',30.73,46.48],HRK:['Харків','Kharkiv',36.23,49.99],
 DNK:['Дніпро','Dnipro',35.05,48.46],ZPR:['Запоріжжя','Zaporizhzhia',35.14,47.84],
 CEJ:['Чернігів','Chernihiv',31.29,51.5],UZH:['Ужгород','Uzhhorod',22.3,48.62]
};
export const cities:Record<string,[string,string,number,number]>={
 KIE:['Київ','Kyiv',30.52,50.45],POZ_1:['Познань','Poznań',16.93,52.41],CHI:['Кишинів','Chișinău',28.83,47.01],
 AMS:['Амстердам','Amsterdam',4.9,52.37],FRA:['Франкфурт','Frankfurt',8.68,50.11],LON:['Лондон','London',-.13,51.51],
 BEL:['Белград','Belgrade',20.46,44.81],SOF:['Софія','Sofia',23.32,42.7],BIL:['Більбао','Bilbao',-2.93,43.26],
 MAD:['Мадрид','Madrid',-3.7,40.42],PAR:['Париж','Paris',2.35,48.86],POR:['Порту','Porto',-8.61,41.15],
 BRA:['Братислава','Bratislava',17.11,48.15],BUD:['Будапешт','Budapest',19.04,47.5],VIE:['Відень','Vienna',16.37,48.21],
 BRU:['Брюссель','Brussels',4.35,50.85],OTP:['Бухарест','Bucharest',26.1,44.43],ZAG:['Загреб','Zagreb',15.98,45.81],
 COR:['Корк','Cork',-8.47,51.9],DUB:['Дублін','Dublin',-6.26,53.35],GEN:['Женева','Geneva',6.14,46.2],
 PRG:['Прага','Prague',14.42,50.08],HAM:['Гамбург','Hamburg',9.99,53.55],STO:['Стокгольм','Stockholm',18.07,59.33],
 KAU:['Каунас','Kaunas',23.9,54.9],RIG:['Рига','Riga',24.11,56.95],LIS:['Лісабон','Lisbon',-9.14,38.72],
 MRS:['Марсель','Marseille',5.37,43.3],MIL:['Мілан','Milan',9.19,45.46],ATH:['Афіни','Athens',23.73,37.98],
 LJU:['Любляна','Ljubljana',14.51,46.06],THE:['Салоніки','Thessaloniki',22.94,40.64],TARTU:['Тарту','Tartu',26.73,58.38],
 AKL:['Окленд','Auckland',174.76,-36.85],ATL:['Атланта','Atlanta',-84.39,33.75],BHS:['Богарнуа','Beauharnois',-73.87,45.31],
 BOM:['Мумбаї','Mumbai',72.88,19.08],BOS:['Бостон','Boston',-71.06,42.36],CHI_US:['Чикаго','Chicago',-87.63,41.88],
 CPH:['Копенгаген','Copenhagen',12.57,55.68],DEN:['Денвер','Denver',-104.99,39.74],DFW:['Даллас','Dallas',-96.8,32.78],
 HEL:['Гельсінкі','Helsinki',24.94,60.17],PDX:['Портленд','Portland',-122.68,45.52],LAX:['Лос-Анджелес','Los Angeles',-118.24,34.05],
 LIL:['Лілль','Lille',3.06,50.63],LUX:['Люксембург','Luxembourg',6.13,49.61],MAN:['Манчестер','Manchester',-2.24,53.48],
 MIA:['Маямі','Miami',-80.19,25.76],NYC:['Нью-Йорк','New York',-74.01,40.71],OSL:['Осло','Oslo',10.75,59.91],
 PAO:['Пало-Альто','Palo Alto',-122.14,37.44],PHX:['Фінікс','Phoenix',-112.07,33.45],RBA:['Рабат','Rabat',-6.84,34.02],
 SBG:['Страсбург','Strasbourg',7.75,48.58],SCL:['Сантьяго','Santiago',-70.67,-33.45],SEA:['Сіетл','Seattle',-122.33,47.61],
 SIN:['Сінгапур','Singapore',103.82,1.35],SJO:['Сан-Хосе','San Jose',-121.89,37.34],SLC:['Солт-Лейк-Сіті','Salt Lake City',-111.89,40.76],
 STL:['Сент-Луїс','St Louis',-90.2,38.63],SYD:['Сідней','Sydney',151.21,-33.87],WAS:['Вашингтон','Washington',-77.04,38.91],
 WAW:['Варшава','Warsaw',21.01,52.23],YMQ:['Монреаль','Montreal',-73.57,45.5],YTO:['Торонто','Toronto',-79.38,43.65],ZRH:['Цюрих','Zurich',8.54,47.38]
};
const aliases:Record<string,string>={SOF2:'SOF',LON2:'LON',BUC2:'OTP',PRA:'PRG','HAMBURG_SÜDERSTRASSE_':'HAM',AMSTERDAM:'AMS',POZNAN_1:'POZ_1',STOCKHOLM:'STO',MAR:'MRS',MIL2:'MIL',ATH2:'ATH',RIGA:'RIG'};
export const geantLines=ids.map((id):RouteInfo=>{
 const [a,b]=id.split('-').map(code=>aliases[code]??code);
 return {id,a,b,capacity:null,state:'unknown',count:1,active:0,load:null};
});
export function km(a:number[],b:number[]){
 const rad=Math.PI/180;
 const h=Math.sin((a[1]-b[1])*rad/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin((a[0]-b[0])*rad/2)**2;
 return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
}
