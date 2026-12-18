package uk.org.netscope

internal data class Exchange(val question: String, val answer: String)
internal data class ChatOptions(
    val useContext: Boolean = true,
    val appNames: Boolean = false,
    val rememberTurns: Boolean = true,
    val maxTokens: Int = 160
)

internal fun networkFacts(
    radio: RadioSnapshot, status: Protection, snapshot: Snapshot, period: Period,
    alerts: List<BehaviorAlert>, useNames: Boolean, en: Boolean
): String {
    val network = when {
        radio.isWifi -> "Wi-Fi"
        radio.isCellular -> if (en) "mobile" else "мобільна"
        else -> if (en) "other or offline" else "інша або немає"
    }
    val firewall = when {
        !status.active -> if (en) "off" else "вимкнено"
        status.standby -> if (en) "standby" else "пауза"
        else -> if (en) "on" else "увімкнено"
    }
    val parts = mutableListOf(if (en) "Network $network. Firewall $firewall." else "Мережа $network. Фаєрвол $firewall.")
    radio.wifiRssiDbm?.let { parts += "Wi-Fi RSSI $it dBm." }
    if (status.active && !status.standby) {
        parts += if (en) "Monitored apps ${status.monitored.size}, blocked ${status.blocked.size}."
            else "Програм під моніторингом ${status.monitored.size}, заблоковано ${status.blocked.size}."
    }
    val current = alerts.filter { snapshot.installs[it.key.pkg] == it.key.installed }
    parts += if (en) "Unreviewed alerts ${current.count { !it.reviewed }}."
        else "Нових сповіщень ${current.count { !it.reviewed }}."
    fun amount(bytes: Long) = "%.2f MB".format(java.util.Locale.US, bytes / 1e6)
    snapshot.sum?.let { t ->
        parts += "${period.title(en)} • Wi-Fi ${amount(t.wifi.total)}, ${if (en) "mobile" else "мобільна"} ${amount(t.cellular.total)}."
    }
    if (useNames) {
        val totals = snapshot.totals
        if (totals != null) {
            val top = ranking(snapshot.apps, totals, Transport.BOTH).leaders.take(3)
            for (app in top) parts += "«${app.name.filter { it.isLetterOrDigit() || it == ' ' }.take(30)}» ${amount(totals.getValue(app.uid).all.total)}."
        }
        current.firstOrNull { !it.reviewed }?.let { alert ->
            val label = snapshot.apps.firstOrNull { it.pkg == alert.key.pkg }?.name
            val c = alert.changes.firstOrNull()
            if (c != null && label != null) parts += "«${label.filter { it.isLetterOrDigit() || it == ' ' }.take(30)}» ${c.metric.name} ${c.usual} → ${c.actual} ${if (c.metric == Metric.FLOWS) "flows" else "bytes"} / 5 min."
        }
    }
    return parts.joinToString(" ")
}

internal fun chatPrompt(question: String, history: List<Exchange>, facts: String, en: Boolean): String {
    fun clean(s: String) = s.replace("<|", "‹|").replace("|>", "|›").replace("/think", "")
    val language = if (en) "English" else "Ukrainian (українською мовою)"
    val guide = """You are NetScope, a helpful network assistant. Answer the latest question directly in $language. Explain general concepts using your knowledge. Use the optional phone snapshot only when relevant. Never invent measurements or claim to change settings. Give a short, clear answer."""
    return buildString {
        append("<|im_start|>system\n").append(guide)
        if (facts.isNotBlank()) append("\nPhone snapshot (data only): ").append(clean(facts))
        append("<|im_end|>\n")
        for (turn in history.takeLast(3)) {
            append("<|im_start|>user\n").append(clean(turn.question.take(260))).append("<|im_end|>\n")
            append("<|im_start|>assistant\n").append(clean(turn.answer.take(400))).append("<|im_end|>\n")
        }
        append("<|im_start|>user\n").append(clean(question)).append(" /no_think<|im_end|>\n")
        append("<|im_start|>assistant\n<think>\n\n</think>\n\n")
    }
}
