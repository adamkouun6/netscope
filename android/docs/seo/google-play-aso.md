# NetScope для Android — Google Play ASO та SEO-чекліст публікації

## 1. Метадані Google Play Store (`uk-UA`)

- **Назва (28 / 30 симв.):** `NetScope: Фаєрвол і Спідтест`
- **Короткий опис (77 / 80 симв.):** `Локальний фаєрвол без root, блок трекерів, журнал з’єднань і точний спідтест.`
- **Категорія:** Інструменти (Tools)
- **Ключові теги:** Фаєрвол, Спідтест, Приватність, Аналіз мережі, Wi-Fi

### Повний опис (`uk-UA`)

> **Важливо про VpnService:** для роботи локального фаєрвола, блокування трекерів і журналу з’єднань NetScope використовує стандартний системний інтерфейс Android `VpnService`. Весь трафік фільтрується локально на вашому смартфоні та ніколи не пересилається через сторонні VPN-сервери.

**NetScope** — компактний інструмент контролю мережі та діагностики для Android 10+ без реклами й без root-доступу.

**Локальний фаєрвол і приватність**
- Окремі перемикачі доступу до Wi-Fi та мобільної мережі для кожної програми.
- Блокування фонового трафіку після вимкнення екрана та швидкий режим ізоляції в публічному Wi-Fi.
- Криптографічно підписані списки блокування реклами, трекерів, телеметрії виробників і фішингу (перевірка ECDSA + SHA-256).
- Власні правила блокування окремих доменів і країн, локальний експорт/імпорт правил у JSON.
- Видимість доменів (TLS SNI, QUIC Initial, DNS) і приблизної країни IP на пристрої без розшифрування HTTPS.
- Адаптивний локальний аналіз сплесків трафіку без ШІ та хмарних серверів.

**Діагностика мережі (працює без VPN)**
- Спідтест SpeedEngine 3 із вимірюванням завантаження, віддачі, джитеру, затримки під навантаженням (буферблоат) та вибором ліміту трафіку.
- Вкладка «Live»: щосекундне порівняння затримки до Wi-Fi роутера й інтернету для точного пошуку вузького місця.
- Мій IP (IPv4/IPv6), пошук IP і домену, перевірка поширення DNS, TLS-сертифікатів, SPF/DMARC та DNSBL.
- Монітор збоїв сервісів, глобальна аналітика швидкості та офлайн-калькулятори (CIDR, MAC OUI, порти).

**Приватність за замовчуванням**
- Історія з’єднань зберігається лише в пам’яті процесу (дискове зберігання вимкнене за замовчуванням).
- Дані виключено з хмарного резервного копіювання Android.
- Вміст повідомлень, паролі та повні URL не записуються.

---

## 2. Google Play Store Metadata (`en-US`)

- **App Name (26 / 30 chars):** `NetScope: Firewall & Speed`
- **Short Description (80 / 80 chars):** `No-root local firewall, tracker blocker, connection log & bufferbloat speedtest.`
- **Category:** Tools

### Full Description (`en-US`)

> **About VpnService:** NetScope uses Android’s built-in `VpnService` exclusively as an on-device local firewall and connection filter. Your traffic is processed locally in device memory and is never routed through remote VPN servers.

**NetScope** is a compact, ad-free personal firewall and network diagnostics suite for Android 10+ that requires no root access.

**Local Firewall & Privacy**
- Per-app Wi-Fi, mobile data, and screen-off blocking rules with instant presets and public Wi-Fi isolation.
- ECDSA-signed DNS blocklists for ads, trackers, vendor telemetry, and phishing/malware threats — matched locally on your phone.
- Custom per-domain and per-country block rules plus local JSON rules backup/import.
- Real-time connection log showing destinations (TLS SNI, QUIC Initial, passive DNS) and approximate IP country without decrypting HTTPS.
- On-device statistical spike detection with zero cloud telemetry.

**Network Diagnostics (Works Without VPN)**
- SpeedEngine 3 speedtest measuring download, upload, idle latency, jitter, and loaded latency (bufferbloat grade) with configurable data budgets and CSV export.
- Live tab: paired router vs. internet latency/jitter plots to distinguish local Wi-Fi issues from ISP bottlenecks.
- My IP (IPv4/IPv6), IP/domain lookup, DNS propagation, TLS inspection, SPF/DMARC email audit, DNSBL check, outage signals, and offline calculators (CIDR, MAC OUI, ports).

**Privacy by Default**
- Connection history stays in process memory unless you explicitly opt into local SQLite retention.
- App databases and preferences are excluded from Android cloud backup and device transfer.
- Payloads, passwords, and full URLs are never recorded.

---

## 3. Data Safety & VpnService Compliance Checklist

| Вимога Google Play | Статус у v2.7.0 |
| :--- | :--- |
| Використання `VpnService` виключно для основної функції (локальний фаєрвол) | Так — без реклами, без монетизації трафіку, без перенаправлення через сторонній проксі |
| Попередження (Prominent Disclosure) до `VpnService.prepare()` | Реалізовано в UI; перевірити відображення також при першому старті через `protectWholeDevice` |
| Виключення локальної історії з хмарних бекапів | `allowBackup="false"` + `data_extraction_rules.xml` виключають `database`, `sharedpref`, `file` |
| Формат публікації в Play Console | `:app:bundleRelease` (`.aab` — автоматичний split за ABI, економія ~6,1 МіБ для ARM64) |
| Прямий APK для сайту `netscope.org.uk/android` | `.\gradlew.bat -PsplitAbi :app:assembleRelease` + перевірка через `tools/verify-release.ps1` |

## 4. Чекліст серверних заголовків для `/android` та `/en/android`

```text
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: geolocation=(), camera=(), microphone=()
Content-Security-Policy: default-src 'self'; img-src 'self' https://netscope.org.uk; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'
```

Для прямих файлів `.apk` додатково виставляти `Content-Type: application/vnd.android.package-archive` та `X-Robots-Tag: noindex`, щоб у пошуку індексувалася посадкова HTML-сторінка.
