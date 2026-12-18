import {localized} from '@/lib/site';
import {translate,useTranslator} from './language';
import {selectionBudget} from '@/lib/node-selection';

export function SpeedGuide(){
  const en=useTranslator()===translate;
  const t=(uk:string,english:string)=>en?english:uk;
  const questions=[
    [t('Чому швидкість нижча за тариф?','Why is the speed lower than my plan?'),
     t('Призупиніть великі завантаження. Повторіть тест на тому самому сервері спочатку через Wi-Fi, потім через кабель. Якщо кабель помітно швидший, перевірте сигнал і завантаженість Wi-Fi.','Pause large downloads. Test the same server over Wi-Fi and then Ethernet. If Ethernet is much faster, check your wireless signal and congestion.')],
    [t('Чому зависає відеодзвінок?','Why do video calls freeze?'),
     t('Джитер показує, як змінюється затримка між пробами. Якщо пінг росте під час віддачі, пакети можуть чекати у черзі (bufferbloat). Призупиніть синхронізацію та повторіть дзвінок.','Jitter describes how much latency changes between probes. If ping rises during upload, packets may be waiting in a queue (bufferbloat). Pause syncing and retry the call.')],
    [t('Чому результати різних серверів відрізняються?','Why do servers give different results?'),
     t('Кожен маршрут має свою затримку та навантаження. Для порівняння зафіксуйте вузол і режим. Мінімальний пінг показує найшвидшу відповідь, медіана — типову.','Routes differ in latency and load. Keep the server and mode fixed when comparing results. Minimum ping is the fastest response, while the median describes a typical one.')],
    [t('Скільки даних витратить тест?','How much data does a test use?'),
     t('Поточний ліміт під кнопкою стосується обох напрямків разом. Економний режим обмежує тест до 16 МіБ. Для інших режимів кожне автоматичне порівняння додає до ','The limit below Start covers both directions together. Eco caps the test at 16 MiB. In other modes each automatic comparison adds up to ')+selectionBudget(false)+t(' МіБ. Буфери й службовий трафік додаткові.',' MiB. Buffers and protocol overhead are extra.')],
    [t('Що надіслати провайдеру?','What should I send my ISP?'),
     t('Відкрийте звіт після тесту й перевірте час, сервер та швидкість. Додавайте IP лише за потреби.','After the test, open the support report and check its timestamp, server and speeds. Include your IP only when needed.')]
  ];
  const url='https://netscope.org.uk'+localized('/speed',en);
  return <section className="speed-faq">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify({
      '@context':'https://schema.org','@type':'WebApplication',name:'NetScope',applicationCategory:'UtilitiesApplication',
      operatingSystem:'Any',inLanguage:en?'en':'uk',url,offers:{'@type':'Offer',price:0,priceCurrency:'UAH'}
    })}}/>
    <h2>{t('Як зрозуміти результат','Understanding your result')}</h2>
    {questions.map(([q,a])=><details key={q}><summary>{q}</summary><p>{a}</p></details>)}
    <details id="method"><summary>{t('Методика й калібрування Speed Engine 3.0','Speed Engine 3.0 methodology and calibration')}</summary>
      <p>{t('Для рівномірного завантаження від 4 с пропускаємо 750 мс прогріву й усереднюємо середні 16 із 20 інтервалів. В інших випадках беремо середню швидкість. Для віддачі враховуємо час до відповіді на останній запит.','For steady downloads of at least 4 seconds we skip 750 ms of warm-up and average the middle 16 of 20 intervals. Otherwise we use the full mean. Upload time includes waiting for the last response.')}</p>
      <p>{t('16.12.2026 у Chrome на Windows порівняли покази з лічильниками локального сервера. По одному виміру за лімітів 100, 500 і 1000 Мбіт/с. Найбільша розбіжність серед шести показів — 0,49%. За ліміту 1000 сервер прийняв 379 Мбіт/с. Гігабітну віддачу та зовнішні маршрути так не перевіряли.','On 16 Dec 2026 we compared Chrome on Windows with local server counters. One test per limit (100, 500 and 1000 Mbps) gave a maximum difference of 0.49% across six readings. At the 1000 Mbps limit the server received 379 Mbps. This did not validate gigabit uploads or external routes.')}</p>
    </details>
    <a className="inline-button" href={localized('/guide',en)+'#speed'}>{t('Мережевий посібник','Network guide')} →</a>
  </section>
}
