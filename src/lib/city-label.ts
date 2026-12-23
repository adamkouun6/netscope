import {detectCity} from './compare';
import type {Identity} from './contracts';

// Place names whose spelling cannot be recovered from Latin letters alone.
const names=new Map(Object.entries({
  'stari kodaky':'Старі Кодаки','novi kodaky':'Нові Кодаки','bila tserkva':'Біла Церква',
  'kamianets podilskyi':'Кам’янець-Подільський',boryspil:'Бориспіль',irpin:'Ірпінь',
  brovary:'Бровари',kremenchuk:'Кременчук',kamianske:'Кам’янське',nikopol:'Нікополь',
  pavlohrad:'Павлоград',kramatorsk:'Краматорськ',sloviansk:'Слов’янськ',mukachevo:'Мукачево',
  warsaw:'Варшава',warszawa:'Варшава',krakow:'Краків',kraków:'Краків',prague:'Прага',
  praha:'Прага',berlin:'Берлін',frankfurt:'Франкфурт',munich:'Мюнхен',vienna:'Відень',
  london:'Лондон',paris:'Париж',amsterdam:'Амстердам','new york':'Нью-Йорк',
  madrid:'Мадрид',rome:'Рим',lisbon:'Лісабон',bucharest:'Бухарест',budapest:'Будапешт',
}));

const letters:Record<string,string>={
  shch:'щ',zh:'ж',kh:'х',ts:'ц',ch:'ч',sh:'ш',ye:'є',yi:'ї',yu:'ю',ya:'я',
  ie:'є',iu:'ю',ia:'я',a:'а',b:'б',v:'в',h:'г',g:'ґ',d:'д',e:'е',z:'з',
  y:'и',i:'і',k:'к',l:'л',m:'м',n:'н',o:'о',p:'п',r:'р',s:'с',t:'т',u:'у',f:'ф',
};

const regions:Record<string,string>={
  cherkasy:'Черкаська',chernihiv:'Чернігівська',chernivtsi:'Чернівецька',dnipropetrovsk:'Дніпропетровська',
  dnipro:'Дніпропетровська',donetsk:'Донецька','ivano frankivsk':'Івано-Франківська',kharkiv:'Харківська',
  kherson:'Херсонська',khmelnytskyi:'Хмельницька',khmelnytskyy:'Хмельницька',kirovohrad:'Кіровоградська',
  kyiv:'Київська',luhansk:'Луганська',lviv:'Львівська',mykolaiv:'Миколаївська',mykolayiv:'Миколаївська',
  odesa:'Одеська',odessa:'Одеська',poltava:'Полтавська',rivne:'Рівненська',sumy:'Сумська',ternopil:'Тернопільська',
  vinnytsia:'Вінницька',vinnytsya:'Вінницька',volyn:'Волинська',zakarpattia:'Закарпатська',zakarpattya:'Закарпатська',
  transcarpathia:'Закарпатська',zaporizhzhia:'Запорізька',zaporizhzhya:'Запорізька',zhytomyr:'Житомирська',
};

/** Ukrainian region name for the geo databases' Latin spelling; unknown names stay as they are. */
export function ukrainianRegion(profile:Identity|null){
  const region=profile?.region?.trim();
  if(!region||profile?.countryCode!=='UA')return region;
  const key=region.toLowerCase().replace(/['’]/g,'').replace(/-/g,' ').replace(/ (oblast|region)$/,'');
  if(/^(kyiv|kiev) city$/.test(key))return 'м. Київ';
  if(key==='crimea'||key.endsWith('republic of crimea'))return 'АР Крим';
  return Object.hasOwn(regions,key)?regions[key]+' область':region;
}

export function ukrainianCity(profile:Identity|null){
  const city=profile?.city?.trim();
  if(!city)return city;
  const key=city.toLowerCase().replace(/[- ]+/g,' ');
  const known=detectCity(profile)||names.get(key);
  if(known)return known;
  if(profile?.countryCode!=='UA'||!/^[a-z '’-]+$/i.test(city))return city;
  // Best effort for Ukrainian settlements missing from the dictionary.
  return city.replace(/[a-z]+/gi,word=>{
    const spelling=word.toLowerCase().replace(/skyi$/,'ський').replace(/sk$/,'ськ')
      .replace(/yi$/,'ий').replace(/^y(?![eiua])/,'й');
    const ua=spelling.replace(/shch|zh|kh|ts|ch|sh|ye|yi|yu|ya|ie|iu|ia|[a-z]/g,s=>letters[s]??s);
    return /[a-z]/.test(ua)?word:ua[0].toUpperCase()+ua.slice(1);
  });
}
