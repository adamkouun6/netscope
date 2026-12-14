export const androidApps:Record<string,string>={
 'Дія':'ua.gov.diia.app',monobank:'com.ftband.mono','Приват24':'ua.privatbank.ap24',
 'Київстар':'com.kyivstar.mykyivstar','Vodafone Україна':'ua.vodafone.myvodafone',lifecell:'com.life.my',
 'Нова пошта':'eu.novapost','Укрпошта':'ua.ukrposhta.ukrposhta',Telegram:'org.telegram.messenger',
 YouTube:'com.google.android.youtube',Instagram:'com.instagram.android',Steam:'com.valvesoftware.android.steam.community',
 Discord:'com.discord',Zoom:'us.zoom.videomeetings'
};
export type MobileStatus='opened'|'search'|'missing'|'blocked'|'unknown';
export type AndroidReport={at:number;version:string;apps:Record<string,MobileStatus>};
export type ServiceTest={
 label:string;english:string;source:string;
 status:'ok'|'unknown'|'degraded'|'outage'|'maintenance'|'observations'|'invalid';
 ok?:number;total?:number;since?:string;
};
export type AppHealth={at:number;checks:Record<string,ServiceTest[]>;android?:AndroidReport};
export const actions:Record<string,string>={
 'Додаток':'App','Вхід':'Login','Авторизація':'Sign-in',avtoryzuvatysya:'Sign-in','Запуск':'Launch','Зависання':'Freezes','Завантаження':'Loading',
 'Збої повідомлень':'Messaging','Перерахунок коштів':'Transfers','Помилки транзакцій':'Transactions',
 'Помилка500':'HTTP 500','Сигнал':'Signal','Дзвінки':'Calls','Проблеми з SMS':'SMS',
 'Перегляд відео':'Playback','Завантаження відео':'Video upload','Завантаження ігор':'Game downloads','Оновлення':'Updates','Збої в аудіо':'Audio'
};
export type Issues={slug:string;counts:Record<string,number>};
