package uk.org.netscope

import java.time.LocalDate
import java.time.ZoneId

enum class Period(val label: String, val labelEn: String, val days: Int) {
    TODAY("Сьогодні", "Today", 1), WEEK("7 днів", "7 days", 7), MONTH("30 днів", "30 days", 30);

    fun title(isEn: Boolean) = if (isEn) labelEn else label
    fun start(date: LocalDate, zone: ZoneId) =
        date.minusDays(days - 1L).atStartOfDay(zone).toInstant().toEpochMilli()
}

enum class Transport(val label: String, val labelEn: String) {
    BOTH("Усі", "All"), WIFI("Wi-Fi", "Wi-Fi"), CELL("Мобільна", "Mobile");

    fun title(isEn: Boolean) = if (isEn) labelEn else label
    fun usage(t: Traffic) = when (this) {
        BOTH -> t.all
        WIFI -> t.wifi
        CELL -> t.cellular
    }
}

data class Program(
    val name: String,
    val pkg: String,
    val uid: Int,
    val isSystem: Boolean = false,
    val category: Int = -1
)
data class Ranking(val leaders: List<Program>, val remaining: Long)

fun ranking(apps: List<Program>, totals: Map<Int, Traffic>, transport: Transport): Ranking {
    val unique = apps.distinctBy { it.uid }
    fun amount(app: Program) = transport.usage(totals[app.uid] ?: Traffic()).total
    val leaders = unique.filter { amount(it) > 0 }.sortedByDescending(::amount).take(5)
    return Ranking(leaders, totals.values.sumOf { transport.usage(it).total } - leaders.sumOf(::amount))
}
