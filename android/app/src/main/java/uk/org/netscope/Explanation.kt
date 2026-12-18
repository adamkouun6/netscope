package uk.org.netscope

internal data class ExplanationInput(val metrics: Set<Metric>, val link: Link, val en: Boolean) {
    init { require(metrics.isNotEmpty()) }

    fun basic(): String = when {
        Metric.IDLE_UPLOAD in metrics -> if (en) "Check scheduled backups during device inactivity." else "Перевірте розклад резервного копіювання під час неактивності пристрою."
        Metric.DOWNLOAD in metrics -> if (en) "Check for an update or offline download." else "Перевірте оновлення та завантаження для офлайн-доступу."
        Metric.UPLOAD in metrics -> if (en) "Check photo or file sync." else "Перевірте синхронізацію фотографій або файлів."
        else -> if (en) "Frequent reconnects can increase the flow count." else "Кількість потоків може зрости через повторні підключення."
    }

    fun detail(): String {
        val idle = Metric.IDLE_UPLOAD in metrics
        val up = Metric.UPLOAD in metrics
        val down = Metric.DOWNLOAD in metrics
        val mobile = link == Link.CELL
        val reason = when {
            idle -> if (en) "Scheduled backups can upload files while the device is inactive."
                else "Коли пристрій неактивний, програма може надсилати резервні копії за розкладом."
            up && down -> if (en) "Syncing files across devices can increase both uploads and downloads."
                else "Одночасне надсилання й отримання даних можливе під час синхронізації файлів між пристроями."
            up -> if (en) "Uploading new photos or documents to cloud storage could explain this increase."
                else "Таке зростання можливе, коли програма завантажує нові фото або документи у хмару."
            down -> if (en) "The app may have downloaded an update or saved media for offline use."
                else "Програма могла отримати оновлення або зберегти медіафайли для перегляду офлайн."
            else -> if (en) "Brief interruptions can cause an app to open new connections repeatedly."
                else "Короткі розриви зв’язку можуть змушувати програму знову відкривати з’єднання."
        }
        val extra = if (Metric.FLOWS in metrics && (idle || up || down)) {
            if (en) " Parallel requests could also explain the extra connections."
                else " Кількість потоків також могла зрости через паралельні запити."
        } else ""
        val check = when {
            mobile && (idle || up || down) -> if (en) " Check whether the app allows these transfers over mobile data."
                else " Перевірте в налаштуваннях програми, чи дозволені такі передачі через мобільну мережу."
            idle -> if (en) " Compare the event time with your backup schedule."
                else " Зіставте час події з розкладом резервного копіювання."
            up -> if (en) " Check when the app last synced."
                else " Перевірте час останньої синхронізації у програмі."
            down -> if (en) " Review recent downloads in the app."
                else " Перегляньте список останніх завантажень у програмі."
            mobile -> if (en) " Check whether mobile coverage changed around that time."
                else " Пригадайте, чи змінювалося покриття мобільної мережі в цей час."
            else -> if (en) " Compare the event time with network interruptions and journal entries."
                else " Зіставте час події з перебоями зв’язку та записами журналу."
        }
        return reason + extra + check
    }
}

internal fun BehaviorAlert.explanationInput(en: Boolean) =
    ExplanationInput(changes.map { it.metric }.toSet(), key.link, en)
