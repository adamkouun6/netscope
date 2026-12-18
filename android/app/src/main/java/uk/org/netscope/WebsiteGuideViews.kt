package uk.org.netscope

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import java.util.Locale

@Composable
fun WebsiteGuideSection(apiBaseUrl: String, isEn: Boolean) {
    val palette = LocalNetScopePalette.current
    val context = LocalContext.current
    var mbps by remember { mutableFloatStateOf(100f) }

    // Interactive Mbps <-> MB/s converter (from /guide)
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(if (isEn) "Network guide" else "Мережевий посібник", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
        Text(
            if (isEn) "How much data can you receive in one second?"
            else "Скільки даних можна отримати за секунду?",
            color = palette.muted,
            fontSize = 13.sp
        )
        Text(
            "${mbps.toInt()} ${if (isEn) "Mbps" else "Мбіт/с"} ≈ ${"%.1f".format(Locale.US, mbps / 8f)} ${if (isEn) "MB/s" else "МБ/с"}",
            color = palette.onSurface,
            fontSize = 20.sp,
            fontWeight = FontWeight.Medium,
            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum")
        )
        // Common tariff speeds instead of a fine-grained slider
        val presets = listOf(50f, 100f, 300f, 500f, 1000f)
        Choices(presets.map { "${it.toInt()}" }, presets.indexOf(mbps).coerceAtLeast(0)) { mbps = presets[it] }
        Text(
            if (isEn) "Theoretical limit (1 byte = 8 bits). Actual speeds also depend on Wi-Fi, server and route."
            else "Теоретична межа (1 байт = 8 бітів). Реальна швидкість залежить від Wi-Fi, сервера та маршруту.",
            color = palette.muted,
            fontSize = 12.sp
        )
    }

    val chapters = listOf(
        Triple(
            if (isEn) "Internet speed" else "Швидкість інтернету",
            if (isEn) "Download measures how quickly you receive data; upload matters for video calls and sending files. Run the test twice: one result can be skewed by background downloads."
            else "Завантаження показує швидкість отримання даних, віддача важлива для відеодзвінків і надсилання файлів. Зробіть вимір двічі: на один результат можуть вплинути фонові завантаження.",
            if (isEn) "Tip: Pause large downloads and test twice on the same server."
            else "Порада: Призупиніть великі завантаження і зробіть два виміри на одному сервері."
        ),
        Triple(
            if (isEn) "Ping, jitter and freezes" else "Пінг, джитер і зависання",
            if (isEn) "Ping is the round-trip time to a server; jitter is the variation between consecutive probes. High latency under load (bufferbloat) causes choppy video calls."
            else "Пінг — час відповіді сервера, джитер — розкид між сусідніми пробами. Різке зростання затримки під навантаженням (bufferbloat) викликає зависання дзвінків.",
            if (isEn) "Tip: Run Chronograph (5 min) if calls freeze despite high speed."
            else "Порада: Запустіть Хронограф (5 хв), якщо дзвінки зависають при високій швидкості."
        ),
        Triple(
            if (isEn) "DNS and domain names" else "DNS і доменні імена",
            if (isEn) "A holds IPv4, AAAA holds IPv6, MX routes email, TXT carries SPF/DMARC, and TTL controls how long resolvers cache answers."
            else "A містить IPv4, AAAA — IPv6, MX направляє пошту, TXT зберігає SPF/DMARC, а TTL задає час кешування відповіді.",
            if (isEn) "Tip: After DNS changes, compare resolvers in Tests → Tools → DNS."
            else "Порада: Після змін DNS порівняйте резолвери в «Тести → Інструменти → DNS»."
        ),
        Triple(
            if (isEn) "IP, VPN and privacy" else "IP, VPN і приватність",
            if (isEn) "Multiple subscribers can share one public IP (CGNAT). GeoIP city may point to your ISP node rather than your exact address."
            else "Кілька абонентів можуть мати одну публічну IP (CGNAT). Місто за IP іноді вказує на вузол провайдера, а не вашу точну адресу.",
            if (isEn) "Tip: Diagnostic reports exclude your IP address by default."
            else "Порада: Діагностичні звіти вимикають вашу IP-адресу за замовчуванням."
        ),
        Triple(
            if (isEn) "Outages and reports" else "Збої та скарги",
            if (isEn) "Official incidents come from services themselves; community reports show user complaints; OONI tests measure web reachability."
            else "Офіційні інциденти публікує сам сервіс, скарги надходять від користувачів, а OONI перевіряє вебдоступність.",
            if (isEn) "Tip: Test the service on mobile data to isolate ISP vs service issues."
            else "Порада: Перевірте сервіс через мобільну мережу, щоб відокремити проблему провайдера."
        )
    )

    for ((title, body, tip) in chapters) {
        GlassCard(radius = 16.dp, padding = 16.dp) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            Text(body, color = palette.muted, fontSize = 12.sp)
            Text(tip, color = palette.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
    }

    // About NetScope + Privacy/Terms links
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(if (isEn) "About NetScope" else "Про NetScope", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        Text(
            if (isEn) "One person builds and maintains NetScope with help from AI — combining native Android firewall & traffic inspection with the full netscope.org.uk diagnostic suite."
            else "За NetScope стоїть одна людина, яка розвиває проєкт за допомогою ШІ — поєднуючи нативний Android-фаєрвол та аналіз трафіку з повним набором діагностики netscope.org.uk.",
            color = palette.muted,
            fontSize = 12.sp
        )
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(
                "/privacy" to (if (isEn) "Privacy ↗" else "Приватність ↗"),
                "/terms" to (if (isEn) "Terms ↗" else "Умови ↗"),
                "/guide" to (if (isEn) "Web guide ↗" else "Вебпосібник ↗")
            ).forEach { (path, label) ->
                TextButton(onClick = {
                    // Legal pages always come from the official site, whatever server is configured
                    val url = "${UserSettings.DEFAULT_API_BASE}${if (isEn) "/en" else ""}$path"
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) }
                }) { Text(label, color = palette.onSurface, fontSize = 14.sp) }
            }
        }
    }
}
