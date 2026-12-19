package uk.org.netscope

// Speed test modes and server choice, kept in sync with the website (src/components/speed-panel.tsx,
// src/lib/node-selection.ts). Pure Kotlin, unit-tested on the JVM.

/** Engine profiles. ECO/QUICK/ADAPTIVE are kept for the Live tab and stored history. */
/**
 * Timing and probe counts match the website's modes (src/lib/performance.ts): ECO = eco, QUICK = quick,
 * ADAPTIVE and FULL = adaptive (the site's Auto and Full plans), LONG = pro. [streams] is the ceiling of the dynamic stream ramp.
 * [earlyStop]: finish a direction once throughput is steady. [forecast]: size the byte budget from
 * the measured rate instead of reserving the whole cap.
 */
enum class SpeedTestMode(
    val label: String, val durationSec: Int, val capMiB: Int, val streams: Int, val probes: Int,
    val earlyStop: Boolean = false, val forecast: Boolean = false
) {
    ECO("Економний", 3, 16, 2, 5, earlyStop = true),
    QUICK("Швидкий", 4, 48, 6, 7, earlyStop = true),
    ADAPTIVE("Адаптивний", 10, 256, 6, 12, forecast = true),
    FULL("Повний", 10, 1024, 6, 12, forecast = true),
    LONG("Тривалий", 20, 2560, 6, 30, forecast = true)
}

/** What the user picks. AUTO is the default, like on the website. */
enum class SpeedPlan { AUTO, ECO, FULL, LONG }

object SpeedPlans {
    /** Data ceiling of the automatic plan, as on the website. Larger budgets need confirmation. */
    const val AUTO_CAP_MIB = 1024
    val BUDGETS = listOf(16, 32, 48, 128, 256, 512, 1024, 2560)

    /** On mobile data or with Data Saver the automatic plan switches to the 16 MiB test. */
    fun resolve(plan: SpeedPlan, lowData: Boolean): SpeedTestMode = when (plan) {
        SpeedPlan.AUTO -> if (lowData) SpeedTestMode.ECO else SpeedTestMode.FULL
        SpeedPlan.ECO -> SpeedTestMode.ECO
        SpeedPlan.FULL -> SpeedTestMode.FULL
        SpeedPlan.LONG -> SpeedTestMode.LONG
    }

    fun budgets(mode: SpeedTestMode): List<Int> = BUDGETS.filter { it <= mode.capMiB }

    /** Budget actually used: a manual choice if it fits the mode, else the mode's ceiling. */
    fun budget(mode: SpeedTestMode, manual: Int?): Int =
        manual?.takeIf { it in budgets(mode) } ?: mode.capMiB

    fun needsConfirmation(budgetMiB: Int) = budgetMiB > AUTO_CAP_MIB

    fun size(miB: Int, en: Boolean): String = when {
        miB >= 1024 && miB % 1024 == 0 -> "${miB / 1024} ${if (en) "GiB" else "ГіБ"}"
        miB >= 1024 -> (if (en) "%.1f GiB" else "%.1f ГіБ").format(java.util.Locale.ROOT, miB / 1024.0).let { if (en) it else it.replace('.', ',') }
        else -> "$miB ${if (en) "MiB" else "МіБ"}"
    }

    fun planName(plan: SpeedPlan, en: Boolean): String = when (plan) {
        SpeedPlan.AUTO -> if (en) "Auto" else "Авто"
        SpeedPlan.ECO -> if (en) "Economy · 16 MiB" else "Економний · 16 МіБ"
        SpeedPlan.FULL -> if (en) "Full · 10 s" else "Повний · 10 с"
        SpeedPlan.LONG -> if (en) "Long · 20 s" else "Тривалий · 20 с"
    }

    /** The single line shown above the start button (replaces the old repeated MiB notes). */
    fun summary(plan: SpeedPlan, lowData: Boolean, manual: Int?, en: Boolean): String {
        val mode = resolve(plan, lowData)
        val cap = size(budget(mode, manual), en)
        return if (mode == SpeedTestMode.ECO) {
            if (plan == SpeedPlan.AUTO) (if (en) "Mobile data · economy test · up to $cap" else "Мобільні дані · економний тест · до $cap")
            else (if (en) "Economy test · up to $cap · server sees IP" else "Економний тест · до $cap · сервер бачить IP")
        } else {
            (if (en) "≈${mode.durationSec} s per direction · up to $cap · server sees IP"
            else "≈${mode.durationSec} с на кожен напрямок · до $cap · сервер бачить IP")
        }
    }

    data class Candidate(val id: String, val ms: Double?, val mbps: Double?, val upMbps: Double? = null)

    /** Auto server selection score, ported from rankNodes() in src/lib/node-selection.ts. */
    fun rank(rows: List<Candidate>): List<Candidate> {
        val best = rows.maxOfOrNull { if (it.ms == null) 0.0 else it.mbps ?: 0.0 } ?: 0.0
        val bestUp = rows.maxOfOrNull { if (it.ms == null) 0.0 else it.upMbps ?: 0.0 } ?: 0.0
        val hasUpload = bestUp > 0
        fun score(r: Candidate): Double {
            val ms = r.ms ?: return -2.0
            val mbps = r.mbps
            if (best <= 0 || mbps == null || mbps <= 0) return -1.0
            val lat = .2 * 40 / (40 + ms)
            if (hasUpload) {
                val down = mbps / best
                val up = (r.upMbps ?: 0.0) / bestUp
                val balance = if (minOf(down, up) < .45) .65 else 1.0
                return (.52 * down + .28 * up) * balance + lat
            }
            return .8 * mbps / best + lat
        }
        return rows.sortedWith(compareByDescending<Candidate> { score(it) }.thenBy { it.ms ?: Double.MAX_VALUE })
    }

    /** Like the website: the two lowest-ping nodes get short probes (4 MiB down + 2 MiB up each). */
    const val SHORTLIST = 2
    const val PROBE_DOWN_BYTES = 4 * 1048576
    const val PROBE_UP_BYTES = 2 * 1048576
}
