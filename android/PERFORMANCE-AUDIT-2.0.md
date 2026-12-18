# NetScope Android 2.0.0 · Аудит продуктивності фаєрвола

15 грудня 2026 · versionCode 18 · minSdk 29 · targetSdk 37 · ARM64 та x86_64

**Перший пріоритет — розблокувати шлях пакета.** Прибрати розпакування довідника країн перед першим читанням TUN, скоротити роботу під монітором ConnectionLog, відокремити SQLite від обліку пакетів та виправити завершення роботи служби. Далі виміряти, чи виправдана зміна JNI. Окремо виправити втрату сповіщення про решту непрочитаних подій.

**Межі доказів.** Це статичний аудит вихідного коду. До зупинки тесту на Samsung SM-S901U1 з Android 16 підтверджено дозвіл на сповіщення, увімкнені перемикачі аналізу та сповіщень, одну програму під моніторингом, підключений локальний VPN і успішний HTTPS-запит тестового клієнта на 16 384 байти через Wi-Fi. Android показав службове сповіщення №1. Сплеску після 12 активних вікон і системного сповіщення №14 не перевірено. Немає замірів енергії, пропускної здатності, тривалості GC, дампів heap чи доказів дедлоку. Оцінки нижче описують механізми та ризики. Відсотки прискорення можна називати лише після порівняння збірок.

**Як читати звіт.** Шляхи Kotlin скорочено від [каталогу застосунку](app/src/main/java/uk/org/netscope/). Рядки вказано для стану під час аудиту. Фрагменти показують пропоновані зміни. Нові допоміжні типи та функції в них потребують інтеграції. Код робочого застосунку в межах аудиту не змінювався.

## Що вже зроблено вдало

- [Firewall.kt](app/src/main/java/uk/org/netscope/Firewall.kt#L297) задає blocking TUN. Читання через FileInputStream та запис через FileOutputStream відбуваються в Dispatchers.IO. [Pull](engine/main.go#L93) чекає на ReadContext. Циклу з постійним опитуванням порожнього TUN немає. Перехід на epoll для одного TUN без вимірів не обґрунтований.
- На вході є повторно використовуваний буфер 32 КіБ, на виході 1500 байтів. У Go є пул UDP-буферів. Обмежено кількість слотів пересилання, видимих записів, активних потоків, DNS-записів і станів розбору TLS/QUIC.
- Пошук рішення за пакетом використовує мапи з очікуваним O(1). Є швидкий шлях для однієї програми. Пошук країни виконується двійковим пошуком O(log n) для нового потоку. Trie для цих правил не потрібне.
- В обробнику пакета немає запитів до SQLite або Room. Використано SQLiteOpenHelper, WAL, транзакції для пакетів записів і окремий executor. Підсумки читаються в Dispatchers.IO. За замовчуванням детальна історія на диску вимкнена.
- Немає власних WakeLock, періодичного WorkManager чи AlarmManager. Служба викликає startForeground до конфігурації, використовує тип systemExempted для VPN. Потрібно зберегти перевірку права на VPN при автозапуску. [Умови Android для foreground service](https://developer.android.com/develop/background-work/services/fgs/service-types).
- Немає підстав називати обмежені кеші витоком. Перевіряти треба залишкові об’єкти після зміни мережі, закриття VPN та повторного запуску.

## Шлях пакета і пам’ять

### 1. Висока · Розпакування довідника затримує перший пакет

[Firewall.kt 329–338](app/src/main/java/uk/org/netscope/Firewall.kt#L329), [Destinations.kt 13–24](app/src/main/java/uk/org/netscope/Destinations.kt#L13), Connections.kt 63.

Після establish() і публікації активного стану обидва напрямки чекають на читання GZIP. У поточному countries.bin таблиця займає **18 637 038 байтів, або 17,77 МіБ** без заголовка. Companion object тримає її до завершення процесу. Зміна мережі під час завантаження може запустити ще одне розпакування. Це вимір розміру даних, а не PSS.

**Рішення.** Запускати обидва напрямки одразу. Окремо виконувати одне завантаження на процес. Поточний запис має вміти отримати країну пізніше, без повторного зарахування байтів. Альтернатива для порівняння — розпакована таблиця у файлі з read-only mmap. Поточний GZIP напряму для двійкового пошуку не підходить.

```kotlin
// Власник має час життя процесу й використовує applicationContext.
private val countryLoad = appScope.async(Dispatchers.IO, start = CoroutineStart.LAZY) {
    try {
        app.assets.open("countries.bin").use(CountryIndex::load)
    } catch (e: IOException) {
        null
    } catch (e: IllegalArgumentException) {
        null
    }
}
// У службі, окремо від reader, без await у циклі пакетів.
scope.launch { log.countries = countryLoad.await() }
```

Виміряти час від establish до першого read та PSS після зупинки. Якщо звільняти таблицю за сигналом браку пам’яті, треба скинути і завершений Deferred, який зберігає результат.

### 2. Висока · Спільний монітор серіалізує RX і TX

[Connections.kt 75–190](app/src/main/java/uk/org/netscope/Connections.kt#L75), Firewall.kt 121–124, HistoryStore.kt 84–150, Behavior.kt 49–59.

sent і received утримують один монітор до завершення onDelta. Поки він захоплений, можуть виконуватися пошук країни, оновлення LRU, облік історії під ще одним lock та облік профілю. TX виконує все це до push. Знімок журналу теж чекає цей монітор на Main. Вкладені блокування створюють конкуренцію. Циклу взаємного очікування за прочитаним кодом не встановлено.

**Рішення.** Під коротким блокуванням змінювати лічильники й накопичувати компактні дельти. Передавати готову порцію одному споживачу поза монітором. Не запускати корутину для кожного пакета. Не переносити просто два незалежні callback за межі lock без збереження порядку.

```kotlin
private val gate = Any()
private var pending = DeltaBatch()
fun record(p: ParsedPacket) = synchronized(gate) {
    val flow = updateCountersLocked(p)
    pending.add(flow, p) // Включає epoch, flowId, годину, вікно і стан екрана.
}
fun drain() {
    val batch = synchronized(gate) {
        pending.also { pending = DeltaBatch() }
    }
    consumeInOrder(batch)
}
```

Один споживач, верхня межа розміру порції, сигнал при її заповненні. Перед закриттям вікна аналізу обробити всі попередні дельти. Зміна домену, межа години, очищення та зміна epoch мають бути впорядкованими подіями. Рішення про дозвіл трафіку залишається синхронним.

### 3. Висока · Алокації адрес і статистики для кожного пакета

[Rules.kt 20–34](app/src/main/java/uk/org/netscope/Rules.kt#L20), Connections.kt 113–148, 154–189, Destinations.kt 502–510, DnsCache.kt 24–31.

Для кожного напрямку створюються два зрізи адрес, об’єкти адрес і портів, Endpoint, а для RX ще й обернений ключ. Додаються copy об’єктів Connection, Entry, Usage, FlowDelta, Pair та боксинг Long. За великої кількості коротких пакетів це особливо дорого. Реальну кількість алокацій після R8/ART треба виміряти.

**Рішення.** Спочатку замінити копії статистики змінними примітивними полями під наявним lock. Створювати незалежні immutable-знімки лише для UI та запису. Для адрес читати 4 або 16 байтів прямо з пакета в числові поля, нормалізувати RX під час читання. Ключ для пошуку може бути повторно використовуваним, ключ усередині мапи має бути незмінним. InetSocketAddress потрібен на промаху кешу власника.

```kotlin
private class Totals {
    var rx = 0L
    var tx = 0L
    var packets = 0L
    fun add(n: Int, incoming: Boolean) {
        if (incoming) rx += n else tx += n
        packets++
    }
    fun snapshot() = Usage(down = rx, up = tx)
}
```

Зберегти відокремлення 100 видимих записів від 1024 активних. Числа за один і той самий потік не повинні залежати від прокручування журналу.

### 4. Висока · Додаткові копії при переході Kotlin → C → Go

[engine/bridge.c 7–19](engine/bridge.c#L7), [engine/main.go 77–109](engine/main.go#L77), Firewall.kt 337–345, 360–370, 431.

На TX GetByteArrayRegion копіює дані в локальний масив C, далі C.GoBytes створює копію Go. На RX ToView, copy у C і SetByteArrayRegion додають роботу. Блокуючий Pull тримає потік, але сам по собі не витрачає ядро в циклі. Треба виміряти частку JNI окремо від TCP і журналу.

**Рішення.** Почати з RX. Один direct ByteBuffer на напрямок, отримати адресу через JNI й писати в TUN через FileChannel. Kotlin-парсер також має читати ByteBuffer, інакше виграш може зникнути. Приклад нового JNI-методу, для якого потрібна відповідна Kotlin-декларація.

```c
JNIEXPORT jint JNICALL JNI(pullDirect)(JNIEnv *env, jobject self,
                                        jlong id, jobject dst) {
    void *ptr = (*env)->GetDirectBufferAddress(env, dst);
    jlong cap = (*env)->GetDirectBufferCapacity(env, dst);
    if (!ptr || cap < 1500) return -1;
    return Pull(id, ptr);
}
```

Не зберігати вказівник після JNI-виклику. На TX залишити копію у власну пам’ять Go, доки стек може асинхронно читати пакет. Не тримати критичну секцію JVM під час блокуючого Pull. Порівняти з базовим масивом, як рекомендує [Android JNI tips](https://developer.android.com/training/articles/perf-jni).

### 5. Висока · Розбір домену стоїть перед пересиланням

[Firewall.kt 385–431](app/src/main/java/uk/org/netscope/Firewall.kt#L385), [Destinations.kt 270–293, 341–443](app/src/main/java/uk/org/netscope/Destinations.kt#L270), DnsCache.kt 24–31.

Для придатного QUIC Initial виконуються криптографічні операції, створення Cipher та копії масивів у єдиному читачі TUN. Це стосується початку відповідних з’єднань. Для вже визначеного домену все одно можливий повторний пошук у DNS-кеші. Для заблокованих потоків кеш читається, але ConnectionLog.sent згодом обнуляє результат.

**Рішення.** Прибрати безрезультатний пошук для заблокованих потоків. Відділити рішення про пересилання від необов’язкових метаданих. Зберегти первинний запис потоку до push, щоб швидка відповідь знайшла його. За переповнення обмеженої черги можна пропустити збагачення, але не облік трафіку.

```kotlin
val flow = log.recordHeaderAndBytes(ep, epoch, allowed, n, now)
if (allowed) {
    NativeStack.push(handle, buffer, n)
    if (flow.needsMetadata && isCandidate(buffer, n)) {
        metadataPool.tryAcquire()?.let { item ->
            item.capture(flow.id, epoch, buffer, n) // Копія лише потрібного фрагмента.
            if (!metadataQueue.trySend(item).isSuccess) item.release()
        }
    }
}
```

Один споживач зберігає порядок фрагментів і повертає буфер у finally. Перевірити epoch **і** flowId перед оновленням. Не записувати вміст пакетів на диск. Облік історії повинен отримати зміну домену навіть після останнього пакета.

## Фонова робота, Doze та життєвий цикл

### 6. Висока · Півсекундний таймер живе без відкритого журналу

[Firewall.kt 211–232](app/src/main/java/uk/org/netscope/Firewall.kt#L211), MainActivity.kt 190–194, 537, NetScopeViewModel.kt 61–80.

ensureWatcher прокидається кожні 500 мс навіть без споживача. Це до 7200 перевірок за годину активного CPU. subscriptionCount частково захищає від копіювання, однак екран верхнього рівня підписаний на історію на всіх вкладках. За наявності активного вікна можливі зайві знімки, distinctBy і сортування. Таймер delay сам не є апаратним пробудженням зі сну. Потік liveSpeeds уже використовує WhileSubscribed.

**Рішення.** Залишити мережевий callback незалежним від UI. Знімки робити у фоновому dispatcher лише за активної підписки з екранів, де дані потрібні. Окремо публікувати фінальний стан при зупинці. Для лічильника блокувань застосувати такий самий принцип із власною підпискою.

```kotlin
val visibleHistory = flow {
    var seen = -1L
    while (currentCoroutineContext().isActive) {
        val version = log.version
        if (version != seen) {
            emit(log.snapshot())
            seen = version
        }
        delay(500)
    }
}.flowOn(Dispatchers.Default).stateIn(
    viewModelScope, SharingStarted.WhileSubscribed(0), emptyList()
)
```

Підписку collectAsStateWithLifecycle перенести в споживача. Якщо верхній рівень продовжить збирати цей потік, виграш обмежений. За активного статичного UI наступний крок — сигнал зміни з обмеженням частоти.

### 7. Середня · Два п’ятисекундні цикли без корисної роботи

[Firewall.kt 125–130](app/src/main/java/uk/org/netscope/Firewall.kt#L125), BehaviorStore.kt 110–130, [HistoryStore.kt 630–655](app/src/main/java/uk/org/netscope/HistoryStore.kt#L630).

Навіть коли аналіз вимкнено, викликається tick. Singleton HistoryStore на весь час життя процесу запускає flush кожні 5 секунд, навіть у MEMORY_ONLY. У режимі без диска раннє повернення до оновлення lastPrune може означати створення порожніх колекцій на кожному такому виклику. Це до 1440 перевірок за годину роботи обох таймерів разом. Вони не доводять фактичних пробуджень пристрою.

**Рішення.** Аналіз планувати від початку сесії до найближчої межі п’ятихвилинного вікна. При скиданні, зміні мережі чи вимкненні скасувати попереднє завдання і перепланувати від нового start. Для історії активувати один flush за першої дельти порожнього буфера.

```kotlin
val flushQueued = AtomicBoolean()
fun scheduleWrite() {
    if (!isDiskEnabled() || !flushQueued.compareAndSet(false, true)) return
    executor.schedule({
        flushQueued.set(false) // Запис під час flush може запланувати наступний.
        flushWithRetry()
    }, 5, TimeUnit.SECONDS)
}
```

Викликати на переході порожньої порції в непорожню. Окремо дотримуватися політики видалення старої історії при запуску та читанні, навіть якщо трафіку немає. Не створювати WorkManager-задачу на кожну порцію.

### 8. Середня · Сон пристрою й пауза використовують різні годинники

[Firewall.kt 159–172, 238–241](app/src/main/java/uk/org/netscope/Firewall.kt#L159), Behavior.kt 59–72, NetScopeViewModel.kt 65–72.

Пауза обчислюється через currentTimeMillis і одноразову delay. Зміна системного часу або довгий сон можуть порушити очікувану тривалість. При відновленні пізніше ніж на 10 секунд BehaviorWindow відкидає весь інтервал. Така політика зберігає порівнюваність зразків, але уповільнює готовність профілю. Тривалість для поточної швидкості також береться з настінного часу.

**Рішення.** Для тривалостей використовувати elapsedRealtime. Настінний час залишити для дат і підписів. Перевіряти дедлайн при поверненні екрана, зміні мережі, команді служби і завершенні delay. Відрізняти пропущені інтервали від нульового трафіку, не генерувати штучні вікна після сну.

```kotlin
val resumeAt = SystemClock.elapsedRealtime() + minutes * 60_000L
fun remainingMs() = (resumeAt - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
fun reconcilePause() {
    if (paused && remainingMs() == 0L) {
        paused = false
        snoozeJob?.cancel()
        snoozeUntilMs = 0L
        configure()
    }
}
```

У всіх перевірках замінити старе порівняння із системною датою. Не обіцяти точне відновлення під час глибокого сну без окремого механізму. Не додавати постійний WakeLock. [SystemClock](https://developer.android.com/reference/android/os/SystemClock) і [Doze та App Standby](https://developer.android.com/training/monitoring-device-state/doze-standby).

### 9. Висока · Повторні Binder-виклики на головному потоці

[Firewall.kt 32–48, 85, 109–112, 236–295](app/src/main/java/uk/org/netscope/Firewall.kt#L236), NetScopeViewModel.kt 97–104, 136–146, SystemServices.kt 41, 84.

Кожен onCapabilitiesChanged ставить configure на Main.immediate. rules читає всі пакети через PackageManager. Потім configure повторно отримує інформацію та UID-групи. Перевірка незмінності відбувається після цього і повторно будує foreground-сповіщення. При N правилах отримуємо O(N) звернень до системи на подію. На Main це загрожує затримками кадрів, особливо за частих змін Wi-Fi. Перевірка тільки множин назв також не враховує зміну ідентичності встановлення.

**Рішення.** Один знімок конфігурації на покоління. Прочитати UID, час інсталяції та групу один раз у IO. Розділити чисте читання та очищення правил, щоб застаріле завдання не видалило свіжі дані. Повторні події об’єднати. Застосовувати результат послідовно на Main, зіставивши покоління, мережу, UID та час встановлення.

```kotlin
// Виклик з Main. Команди STOP, пауза та onDestroy також інвалідують revision.
private var revision = 0L
private var pendingPlan: Job? = null
private fun refreshPlan() {
    val ticket = ++revision
    pendingPlan?.cancel()
    pendingPlan = scope.launch {
        val plan = withContext(Dispatchers.IO) { readValidatedPlan() }
        if (ticket != revision || !isActive || paused) return@launch
        if (plan != currentPlan) applyPlan(plan)
    }
}
```

Не пропускати початковий startForeground. Сповіщення оновлювати за зміни видимого стану. Не затримувати явні команди користувача тривалим debounce. Кеш скидати при зміні правил, пакетів і мережі.

### 10. Висока · onDestroy чекає на запис до двох секунд

[Firewall.kt 452–493](app/src/main/java/uk/org/netscope/Firewall.kt#L452), HistoryStore.kt 667–675.

finish вже викликає flushAsync. onDestroy повторно ставить flush у чергу і блокує Main через Future.get(2, SECONDS). Якщо SQLite зайнята, головний потік чекає всі попередні задачі. Timeout не означає завершення запису. Для onDestroy без finish немає симетричного markSessionEnd.

**Рішення.** Єдина ідемпотентна процедура завершення сесії. Спершу зупинити надходження нових дельт, асинхронно дочекатися завершення відповідного reader, закрити сесію за її ID на executor сховища. Не чекати диск на Main.

```kotlin
fun finishSessionAsync(sessionId: Long, endedAt: Long) {
    executor.execute {
        writeSessionEndOnce(sessionId, endedAt)
        flushWithRetry()
    }
}
// onDestroy не викликає get(), runBlocking чи join() на Main.
```

Завдання повинен утримувати власник рівня застосунку, а не скасований scope служби. Не покладатися на onDestroy для гарантованого запису. За раптового завершення процесу непідтверджена порція може втратитися. [Життєвий цикл VpnService](https://developer.android.com/reference/android/net/VpnService).

### 11. Висока · Весь стан аналізу серіалізується під монітором

[BehaviorStore.kt 20–51, 110–164](app/src/main/java/uk/org/netscope/BehaviorStore.kt#L20), MainActivity.kt 128, Firewall.kt 118.

init читає та розбирає рядки SharedPreferences, сортує і відразу повторно зберігає профілі. Його викликають під час запуску Activity або служби на Main. persist очищає редактор і серіалізує всі профілі, навіть коли змінився один. Верхня межа — 512 × 49 = 25 088 зразків плюс 100 подій. publish утримує монітор і під час звернення до NotificationManager. Пакетний record використовує окремий lock вікна, отже пряме блокування кожного пакета цим monitor не доведено.

**Рішення.** Завантажувати один раз на IO до початку накопичення. Відокремити серіалізацію від короткої публікації стану. Зберігати лише змінені профілі в транзакції SQLite з окремою політикою видалення. Не робити збереження профілів залежним від режиму детального журналу.

```kotlin
// Один послідовний writer для оновлень, скидання та видалення.
fun storeBatch(batch: ProfileBatch) = db.transaction {
    if (batch.generation != currentGeneration()) return@transaction
    batch.removed.forEach { deleteProfile(it) }
    batch.changed.forEach { (key, profile) -> upsertProfile(key, profile) }
    if (batch.alertsChanged) replaceAlerts(batch.alerts)
}
```

При вимкненні аналізу скинути покоління і поставити видалення в ту саму чергу. Старі записи не повинні повернутися. Для меншої зміни спершу прибрати безумовний persist при init, якщо не було очищення. [Ризики SharedPreferences.apply під час lifecycle](https://developer.android.com/reference/android/content/SharedPreferences.Editor).

## Нативний рушій, UID, MTU та черги

### 12. Висока · Власник потоку кешується без строку дії

[Firewall.kt 362–384](app/src/main/java/uk/org/netscope/Firewall.kt#L362), Connections.kt 69–96.

LRU на 1024 ключі живе до зміни тунелю. Невдале визначення власника зберігається як рядок «Невідомо». Наступні пакети того самого ключа не повторюють запит. Повторне використання адрес і портів може призвести до неправильної атрибуції. Час життя цього кешу не узгоджений із 90-секундною політикою журналу. За багатьох коротких з’єднань синхронний getConnectionOwnerUid на промаху затримує єдиного читача.

**Рішення.** Зберігати окремо результат і дедлайн за монотонним часом. Перевіряти новий TCP-потік з урахуванням повтору SYN, видаляти закриті потоки й коротко кешувати невизначеність. Не змінювати політику пересилання у випадку помилки.

```kotlin
data class Owner(val pkg: String?, val until: Long)
val now = SystemClock.elapsedRealtime()
val cached = ownerCache[ep]?.takeIf { now < it.until && !newConnection }
val owner = cached ?: run {
    val name = resolveOwnerOrNull(ep)
    Owner(name, now + if (name == null) 250L else 30_000L)
        .also { ownerCache[ep] = it }
}
```

250 мс і 30 с — початкові значення для профілювання. Зберегти межу LRU та шлях soleOwner, виміряти miss rate, частку невідомих UID і p95 Binder. Уникати переатрибуції вже врахованих байтів.

### 13. Висока · Тайм-аут UDP окремий для кожного напрямку, буфер 4096 байтів

[engine/main.go 38, 168–210](engine/main.go#L168).

Обидві goroutine встановлюють дедлайн читання на 90 с для свого входу. Якщо один напрямок мовчить, його тайм-аут закриє обидва сокети, навіть коли інший активно передає. Повторне SetReadDeadline виконується для кожної датаграми. Зовнішній UDP-сокет може повернути більшу датаграму, ніж 4096 байтів. Звичайний Read у цей буфер не гарантує виявлення усічення. Пересилання префікса змінює зміст датаграми.

**Рішення.** Спільний годинник активності з монотонним часом. Встановити перший дедлайн до входу в цикл і поновлювати його за тайм-аутом після перевірки обох напрямків. Закриття має належати парі сокетів, звільнення слота має відбутися після завершення обох goroutine.

```go
start := time.Now()
var last atomic.Int64 // Спільна для обох напрямків однієї UDP-сесії.
const idle = 90 * time.Second
// Усередині кожного relay.
if err := in.SetReadDeadline(start.Add(idle)); err != nil { return }
for {
    n, err := in.Read(buf)
    if errors.Is(err, os.ErrDeadlineExceeded) {
        until := start.Add(time.Duration(last.Load())).Add(idle)
        if !time.Now().Before(until) { return }
        if in.SetReadDeadline(until) != nil { return }
        continue
    }
    if err != nil { return }
    last.Store(time.Since(start).Nanoseconds())
    if sent, err := out.Write(buf[:n]); err != nil || sent != n { return }
}
```

На зовнішньому UDPConn окремо застосувати ReadMsgUDP та перевірку flags & syscall.MSG_TRUNC. Усічене повідомлення відкинути повністю з лічильником причини. До підтримки фрагментації не обіцяти пересилання довільних великих датаграм. Збільшення двох буферів на кожен із 512 слотів до 64 КіБ могло б зайняти до 64 МіБ лише під ці буфери. [Go net.Conn та UDPConn](https://pkg.go.dev/net).

### 14. Висока · Неповна підтримка фрагментів і фатальна реакція на завеликий пакет

[Rules.kt 20–34](app/src/main/java/uk/org/netscope/Rules.kt#L20), Firewall.kt 298–300, 339–345, 370–372, engine/bridge.c 8–17, engine/main.go 47, 79, 105–108.

MTU 1500 узгоджений між шарами, але число дублюється. IPv4-перевірка дивиться лише на 13 бітів зсуву. Перший фрагмент із MF може пройти, наступні будуть відкинуті. Парсер IPv6 читає базовий Next Header і не проходить ланцюг розширень. Непідтримувані пакети губляться без окремої статистики. Якщо Pull поверне −1 для завеликого вихідного пакета, check(n > 0) завершить роботу конвеєра. Це встановлений шлях у коді, частота його виконання невідома.

**Рішення.** Відрізняти кінець роботи, помилку дескриптора, переповнення буфера і непідтримуваний пакет. До повної підтримки фрагментів узгоджено відхиляти цілий клас пакетів із лічильником замість часткової передачі. Це тимчасовий захід, який не відновлює доставку. Для повної підтримки потрібні обмежене складання фрагментів, тайм-аут і однозначна атрибуція до застосування правила.

```kotlin
// Після перевірки довжини IPv4-заголовка. Маска охоплює MF і offset, без DF.
if (!v6 && (port(6) and 0x3fff) != 0) {
    stats.fragmentDrops.incrementAndGet()
    return null
}
// У вихідному циклі. Код -1 стосується вже вилученого пакета.
when (val n = NativeStack.pull(handle, response)) {
    -1 -> { stats.oversizeDrops.incrementAndGet(); continue }
    0 -> break
    in 1..response.size -> output.write(response, 0, n)
    else -> error("Invalid pull result")
}
```

Зберегти облік RX після успішного write і штатну зупинку reader при закритті рушія. Передавати MTU й фактичну місткість у JNI, перевіряти їх перед копіюванням. Не зменшувати MTU без замірів. Більший вхідний масив сам по собі не вирішує проблему.

### 15. Середня · Спільна межа TCP/UDP і невидиме насичення черг

[engine/main.go 47, 57, 111–139, 168–178](engine/main.go#L47), Firewall.kt 370–384, 431–432.

Різні обмеження мають різне призначення. 512 — місткість вихідного каналу пакетів, ще 512 — спільні слоти сеансів TCP та UDP, 128 — межа одночасно незавершених запитів TCP Forwarder. Лічильник dropped у Kotlin збільшується на рішенні правила. З нього не видно насичення Go, відмов dial, непідтримуваного протоколу або втрати метаданих. Брак вимірів не дає підстав збільшувати черги.

**Рішення.** Ввести лічильники за причинами. Знімати агрегати на запит, без рядків і JNI-виклику на кожен пакет. Глибину вихідної черги та відмови її запису вимірювати на рівні link endpoint, не виводити їх із кількості слотів.

```go
// Поля stats додати в engine, конструктор перевести на іменовані поля.
select {
case e.slots <- struct{}{}:
    return true
default:
    e.stats.slotFull.Add(1)
    return false
}
```

Порівняти p95/p99 RTT, TCP connect, кількість відмов і максимальну глибину за змішаного TCP/UDP. Перевіряти окремо короткі з’єднання і тривалі передачі. Збільшення черги без прискорення споживача може збільшити затримку.

### 16. Середня · Час життя TCP та завершення старого рушія

[engine/main.go 67–74, 130–166](engine/main.go#L130), Firewall.kt 434–444, 467–478.

Віддалене TCP-з’єднання встановлюється до CreateEndpoint, отже затримка dial лежить на шляху локального встановлення з’єднання. Це зберігає семантику відмови й не варто змінювати її без вимірів. Таймер 30 с запускається лише після повернення io.Copy(local, conn). При локальному half-close, якщо сервер мовчить, цей таймер ще не працює. Потік може довго утримувати слот. End ідемпотентний через CAS, проте Destroy асинхронний, тому старі ресурси можуть тимчасово співіснувати з новим стеком. Витік не доведений.

**Рішення.** Обліковувати обидва копіювання та причини завершення. При скасуванні сесії явно закривати обидва кінці, включно з локальним. Не встановлювати довільну межу 30 с для справної тривалої передачі. За потреби визначити окремий тайм-аут бездіяльності після half-close.

```go
var once sync.Once
closePair := func() {
    once.Do(func() {
        _ = conn.Close()
        _ = local.Close()
    })
}
stop := context.AfterFunc(e.ctx, closePair)
defer stop()
defer closePair()
```

Це заміна попереднього обробника скасування після створення local. До його створення зберегти захист скасування dial. На штатному EOF зберегти CloseWrite і дочекатися другого напрямку. Порівнювати кількість FD, goroutine, активних слотів і обсяг Go heap через 0, 30 та 120 с після зупинки.

## Історія, сповіщення та дрібні оптимізації

### 17. Висока · Знімок очищується до підтвердження SQLite

[HistoryStore.kt 153–175, 450–520, 644–647](app/src/main/java/uk/org/netscope/HistoryStore.kt#L153).

flush копіює кілька колекцій під тим самим lock, який потрібен запису пакетів, і відразу очищує їх. Потім два види даних пишуться в окремих транзакціях. Якщо друга завершиться з помилкою, погодинні підсумки й деталі розійдуться. runCatching в executor ігнорує результат. Поки запис затриманий, pendingFlows та pendingHourly не мають власної межі. MAX_ACTIVE їх не обмежує.

**Рішення.** Міняти активний буфер за O(1) і записувати обидва набори однією транзакцією. Тримати невдалу порцію окремо, без подвійного нарахування. Усі операції запису, очищення та зміни режиму впорядкувати одним writer.

```kotlin
val batch = retryBatch ?: synchronized(lock) {
    pending.also { pending = Pending(generation.get()) }
}
if (batch.generation != generation.get() || mode != HistoryMode.LOCAL_DISK) {
    retryBatch = null
    return
}
try {
    db.transaction {
        writeHourly(this, batch.hourly)
        writeDetails(this, batch.flows)
    }
    retryBatch = null
} catch (e: SQLiteException) {
    retryBatch = batch
    scheduleBoundedRetry(e)
}
```

Винести SQL із внутрішніх транзакцій у функції, які використовують передану БД. Не включати prune в повтор уже підтвердженого запису. Лімітувати кількість рядків і байтів, на переповнення реагувати явною ознакою неповних даних. Не затримувати пересилання через заповнений диск. [Транзакції SQLiteDatabase](https://developer.android.com/reference/android/database/sqlite/SQLiteDatabase).

### 18. Середня · Очищення таблиць запускається за кожної непорожньої порції

[HistoryStore.kt 159–174, 450–520, 588–593](app/src/main/java/uk/org/netscope/HistoryStore.kt#L159).

Раннє повернення за lastPrune працює тільки з порожніми буферами. За безперервного трафіку й активної дискової історії можливі до 720 запусків prune на годину, кожен виконує три DELETE. Це верхня оцінка кількості викликів, не кількості фізичних записів. В обох методах upsert створюються SQLiteStatement без явного close. Для наявних рядків після INSERT OR IGNORE виконується окремий UPDATE.

**Рішення.** Відв’язати частоту очищення від запису. Оновлювати час лише після успіху. Запити тримати в use. Порівняти підтримуваний версією SQLite UPSERT з поточною схемою перед зміною сумісності.

```kotlin
if (mode != HistoryMode.LOCAL_DISK) return
val due = lastPrune == 0L || now < lastPrune || now - lastPrune >= HOUR_MS
if (due) {
    backend.prune(detailsCutoff, hourlyCutoff)
    lastPrune = now
}
// Усередині транзакції запису.
db.compileStatement(insertSql).use { stmt ->
    for (row in rows) {
        stmt.clearBindings()
        bindAndUpsert(stmt, row)
    }
}
```

За скорочення строку зберігання виконати позачергове очищення. Частоту DELETE перевіряти лічильником викликів, запис на носій — за трасою I/O.

### 19. Висока · Одна переглянута подія прибирає сповіщення про всі інші

[BehaviorStore.kt 75–97, 130–145](app/src/main/java/uk/org/netscope/BehaviorStore.kt#L75), [AlertNotifications.kt 14–43](app/src/main/java/uk/org/netscope/AlertNotifications.kt#L14), AlertViews.kt 110–131.

review(event) позначає одну подію, але завжди викликає updateNotice(0), що скасовує №14. Аналогічно обробляється скорочення списку після видалення старих подій. У результаті центр може показувати непрочитані події без системного нагадування. При переході на ввімкнений режим сповіщень наявні події також не синхронізуються. Канал з низькою важливістю реалізує тихі сповіщення. Відсутність звуку сама собою не свідчить про помилку.

**Рішення.** Визначити одну політику лічильника. Після зміни стану передавати актуальну кількість непрочитаних одному послідовному видавцю. Виклик NotificationManager виконувати поза монітором сховища. Якщо застосунок має поважати ручне змахування, не перевидавати незмінне сповіщення на кожному tick.

```kotlin
private val desiredCount = MutableStateFlow(0)
private fun syncCountLocked() {
    desiredCount.value = if (notifications.value && enabled.value)
        alerts.value.count { !it.reviewed } else 0
}
// Один колектор під час ініціалізації сховища. Виконувати після відновлення даних.
appScope.launch(Dispatchers.IO) {
    desiredCount.collect { count -> updateNotice(count) }
}
```

Викликати syncCountLocked після review, publish, reset, setNotifications та відновлення. При скасуванні Android-сповіщення з таким самим числом і появі іншої нової події потрібен додатковий ключ версії, наприклад час найновішої непрочитаної події. Повторно перевіряти дозвіл та канал при поверненні з налаштувань. Сценарії перевірки — дві нові події → перегляд однієї → лічильник 1 → перегляд усіх → скасування №14. Службове №1 при цьому має залишитися. [Notification.Builder](https://developer.android.com/reference/android/app/Notification.Builder).

### 20. Мікрооптимізація · Боксинг у 12 інтервалах активності

[Destinations.kt 502–510](app/src/main/java/uk/org/netscope/Destinations.kt#L502), Connections.kt 110, 157.

Мапа Long → Long оновлюється для кожного дозволеного пакета. Кількість інтервалів фіксована. Після більших змін варто замінити її кільцевим буфером із мітками слотів. Зберегти поведінку при великих стрибках годинника.

```kotlin
private val tags = LongArray(12) { Long.MIN_VALUE }
private val bytes = LongArray(12)
fun record(time: Long, size: Int) {
    val slot = time / INTERVAL
    val i = Math.floorMod(slot, 12L).toInt()
    if (tags[i] != slot) {
        tags[i] = slot
        bytes[i] = 0
    }
    bytes[i] += size.toLong()
}
fun readSlot(slot: Long): Long {
    val i = Math.floorMod(slot, 12L).toInt()
    return if (tags[i] == slot) bytes[i] else 0L
}
```

При clear скидати обидва масиви. Зберегти синхронізацію на рівні ConnectionLog. Не вводити окремий lock на кожну комірку.

## Порядок змін і критерії приймання

1. **Коректність.** Відновити лічильник сповіщень, забезпечити цілісність транзакції, розділити причини втрат. Перевірити, що очищення історії не повертає старих даних і що RX/TX до та після збігаються для контрольного трафіку з урахуванням заголовків.
2. **Мінімальні зміни з низьким ризиком.** Винести завантаження геоданих, прибрати очікування на Main, обмежити prune, скасувати порожні таймери, відв’язати історію від усіх вкладок.
3. **Гарячий шлях.** Ввести примітивні лічильники, коротку зміну порцій під lock і кеш власників з інвалідацією. Перевірити послідовність при перевстановленні, зміні мережі та очищенні.
4. **Нативний рівень.** Окремо перевірити UDP, MTU, завершення копіювань і швидкі перезапуски. Залишити direct buffer лише якщо зменшилися CPU на МіБ або p95/p99 без регресії пропускної здатності.

## Чек-лист вимірювань

Порівнювати однакові оптимізовані збірки й той самий пристрій, сервер, рівень сигналу, температуру та яскравість. Окремо виміряти без VPN, VPN без трафіку, моніторинг без диска, моніторинг з SQLite і додатково адаптивний аналіз. Для енергії від’єднати заряджання під час інтервалу. Знімки до та після, щонайменше три повтори. Не скидати системну історію батареї користувача.

- [ ] **CPU / System Trace.** CPU мс на МіБ і на 1000 пакетів, p50/p95/p99 часу від завершення read до push, від pull до write, очікування моніторів, Binder на Main, перший пакет після establish. Вимірювати очікування даних окремо від роботи над пакетом.
- [ ] **Мережа.** Мбіт/с в обох напрямках, RTT, TCP connect, втрати UDP, промахи UID, насичення слотів та черг, помилки dial, пакетні лічильники з обох боків JNI. Відрізняти протокольні втрати від свідомих рішень фаєрвола.
- [ ] **Memory / GC.** Байти алокацій на пакет, кількість і тривалість GC, Java heap, native heap, RSS/PSS, кількість FD та goroutine після повторних стартів і зупинок. ART allocation recording не показує весь Go heap. Для Go додати агрегати runtime/metrics у діагностичну збірку. [Запис алокацій Android Studio](https://developer.android.com/studio/profile/record-java-kotlin-allocations).
- [ ] **SQLite / I/O.** Кількість транзакцій і prune за годину, p95 flush, розмір WAL, максимальний розмір порції, невдалі записи й повтори, кадри понад бюджет при зміні правил.
- [ ] **Energy / Doze.** CPU у фоні, час часткових WakeLock, wakeup alarms, мережеві байти, тривалість foreground service, пропущені вікна й час відновлення. На Galaxy S22 не розраховувати на доступність рейок ODPM, описаних для Pixel. Для порівняння використовувати Battery Historian за наявності, System Trace та [batterystats](https://developer.android.com/tools/dumpsys). [Обмеження Power Profiler](https://developer.android.com/studio/profile/power-profiler).

```powershell
# Знімки до і після однакового інтервалу. За кількох пристроїв додати -s SERIAL.
adb shell dumpsys batterystats --charged uk.org.netscope.qa
adb shell dumpsys meminfo uk.org.netscope.qa
adb shell dumpsys activity services uk.org.netscope.qa
adb shell dumpsys deviceidle get deep
adb shell cmd notification list | Select-String 'uk.org.netscope.qa'
```

Для енергії порівнювати різницю лічильників за інтервал без зміни циклу заряду. Перевіряти час роботи, стан екрана й активність радіо. Системна оцінка енергії за UID не дає точного виміру витрат лише VPN, особливо за одночасної роботи клієнта.
