package uk.org.netscope

data class Usage(val down: Long = 0, val up: Long = 0) {
    val total get() = down + up
    operator fun plus(other: Usage) = Usage(down + other.down, up + other.up)
}

data class Traffic(val wifi: Usage = Usage(), val cellular: Usage = Usage()) {
    val all get() = wifi + cellular
    operator fun plus(other: Traffic) = Traffic(wifi + other.wifi, cellular + other.cellular)
}

fun bytes(value: Long, isEn: Boolean = false): String {
    var size = value.toDouble()
    val units = if (isEn) listOf("B", "KB", "MB", "GB", "TB") else listOf("Б", "КБ", "МБ", "ГБ", "ТБ")
    val locale = if (isEn) java.util.Locale.US else java.util.Locale.forLanguageTag("uk")
    for (unit in units) {
        if (size < 1000 || unit == units.last()) {
            val digits = if (size == size.toLong().toDouble()) 0 else 2
            return "%.${digits}f %s".format(locale, size, unit)
        }
        size /= 1000
    }
    error("Missing unit")
}
