package uk.org.netscope

import android.content.Intent
import android.net.ConnectivityManager
import android.os.Build
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.text.DateFormat
import java.util.Date

/** "Ще → Списки блокування": categories, exceptions, update status and the whole-device experiment. */
@Composable
internal fun BlocklistsView(
    isEn: Boolean,
    settings: UserSettings,
    snap: Snapshot,
    onUpdateSettings: ((UserSettings) -> UserSettings) -> Unit
) {
    val context = LocalContext.current
    val palette = LocalNetScopePalette.current
    LaunchedEffect(Unit) { Blocklists.init(context) }
    val status by Blocklists.status.collectAsStateWithLifecycle()
    val choice by Blocklists.choice.collectAsStateWithLifecycle()
    val firewall by Firewall.state.collectAsStateWithLifecycle()
    fun t(uk: String, en: String) = if (isEn) en else uk
    fun name(id: String) = status.manifest?.category(id)?.let { if (isEn) it.nameEn else it.nameUk } ?: id
    fun count(id: String) = status.manifest?.category(id)?.count

    // Private DNS with an explicit hostname (strict mode) bypasses NetScope's resolver for every app.
    val strictPrivateDns = remember(firewall.active, status.updating) {
        runCatching {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            cm.getLinkProperties(cm.activeNetwork)?.privateDnsServerName
        }.getOrNull()
    }

    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(t("Списки блокування", "Blocklists"), fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        val loaded = status.active.values.sum()
        Text(
            when {
                status.version == null && status.updating -> t("Завантажуємо списки…", "Downloading lists…")
                status.version == null -> t("Списки ще не завантажені.", "Lists are not downloaded yet.")
                else -> t("Активно %s доменів · оновлено %s", "%s domains active · updated %s").format(
                    "%,d".format(loaded).replace(',', ' '),
                    DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(status.updatedAt))
                )
            },
            color = palette.muted, fontSize = 12.sp
        )
        if (status.stale) Text(
            t("Списки старші за 7 днів. Оновіть їх, коли буде Wi-Fi.", "Lists are older than 7 days. Update them on Wi-Fi."),
            color = palette.warn, fontSize = 12.sp
        )
        status.error?.let { Text(t("Помилка оновлення: ", "Update failed: ") + it, color = palette.warn, fontSize = 12.sp) }
        GlassActionButton(
            text = if (status.updating) t("Оновлюємо…", "Updating…") else t("Оновити зараз", "Update now"),
            enabled = !status.updating,
            modifier = Modifier.fillMaxWidth(),
            onClick = { Blocklists.updateNow(context) }
        )
        Text(
            t("Автоматично раз на добу через Wi-Fi. Підпис кожного оновлення перевіряється вбудованим ключем.",
              "Automatically once a day on Wi-Fi. Every update is checked against the built-in signing key."),
            color = palette.muted, fontSize = 11.sp
        )
    }

    if (strictPrivateDns != null) GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(t("Приватний DNS обходить списки", "Private DNS bypasses the lists"), color = palette.warn, fontWeight = FontWeight.SemiBold)
        Text(
            t("У налаштуваннях телефону задано сервер приватного DNS ($strictPrivateDns). Тоді програми шифрують DNS-запити, і NetScope не бачить доменів. Щоб списки й правила доменів діяли, виберіть «Автоматично» або «Вимкнено».",
              "Your phone uses a named Private DNS server ($strictPrivateDns). Apps then encrypt DNS and NetScope cannot see domains. Choose “Automatic” or “Off” for lists and domain rules to work."),
            color = palette.muted, fontSize = 12.sp
        )
        GlassActionButton(t("Відкрити налаштування мережі", "Open network settings"), accent = false, onClick = {
            runCatching { context.startActivity(Intent(android.provider.Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        })
    }

    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(t("Реклама й трекери", "Ads & trackers"), fontWeight = FontWeight.SemiBold)
        val levels = BlocklistChoice.ADS_LEVELS
        Choices(
            if (isEn) listOf("Off", "Light", "Standard", "Strict") else listOf("Вимк.", "Легкий", "Стандарт", "Посилений"),
            levels.indexOf(choice.adsLevel).coerceAtLeast(0)
        ) { i -> Blocklists.updateChoice(context) { it.copy(adsLevel = levels[i]) } }
        if (choice.adsLevel.isNotEmpty()) count(choice.adsLevel)?.let {
            Text(t("%s доменів", "%s domains").format("%,d".format(it).replace(',', ' ')), color = palette.muted, fontSize = 12.sp)
        }
        HorizontalDivider(color = palette.panelBorder)
        SwitchRow(
            title = name("threats").takeIf { status.manifest != null } ?: t("Загрози: фішинг, шахрайство, шкідливі сайти", "Threats: phishing, scams, malware"),
            subtitle = count("threats")?.let { t("%s доменів", "%s domains").format("%,d".format(it).replace(',', ' ')) },
            checked = choice.threats
        ) { on -> Blocklists.updateChoice(context) { it.copy(threats = on) } }
    }

    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(t("Трекери виробників", "Vendor trackers"), fontWeight = FontWeight.SemiBold)
        if (Build.MANUFACTURER.equals("samsung", ignoreCase = true) && "native-samsung" !in choice.vendors) {
            Text(t("Ваш телефон Samsung: варто ввімкнути «Трекери Samsung».", "Your phone is a Samsung: consider “Samsung trackers”."),
                color = palette.mint, fontSize = 12.sp)
        }
        for (id in BlocklistChoice.VENDORS) {
            SwitchRow(title = name(id), subtitle = null, checked = id in choice.vendors) { on ->
                Blocklists.updateChoice(context) { it.copy(vendors = if (on) it.vendors + id else it.vendors - id) }
            }
        }
    }

    // ---- exceptions ----
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(t("Дозволені домени", "Allowed domains"), fontWeight = FontWeight.SemiBold)
        Text(t("Домен і всі його піддомени ніколи не блокуються списками.", "The domain and its subdomains are never blocked by the lists."),
            color = palette.muted, fontSize = 12.sp)
        var input by rememberSaveable { mutableStateOf("") }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = input, onValueChange = { input = it }, singleLine = true, modifier = Modifier.weight(1f),
                placeholder = { Text("example.com", color = palette.muted, fontSize = 12.sp) },
                shape = RoundedCornerShape(12.dp), colors = networkFieldColors()
            )
            GlassActionButton(t("Додати", "Add"), enabled = input.isNotBlank(), onClick = {
                val d = DomainRuleSet.normalizeDomain(input)
                if (d == null) Toast.makeText(context, t("Некоректний домен", "Invalid domain"), Toast.LENGTH_SHORT).show()
                else { Blocklists.updateChoice(context) { it.copy(allowDomains = it.allowDomains + d) }; input = "" }
            })
        }
        for (d in choice.allowDomains.sorted()) RemovableRow(d, isEn) {
            Blocklists.updateChoice(context) { it.copy(allowDomains = it.allowDomains - d) }
        }
    }

    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(t("Програми без фільтрації", "Apps without filtering"), fontWeight = FontWeight.SemiBold)
        Text(t("Для цих програм списки не застосовуються (наприклад, банки). Правила доступу до мережі діють і далі.",
               "Lists are not applied to these apps (e.g. banking). Network access rules still apply."),
            color = palette.muted, fontSize = 12.sp)
        var query by rememberSaveable { mutableStateOf("") }
        OutlinedTextField(
            value = query, onValueChange = { query = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            placeholder = { Text(t("Знайти програму", "Find an app"), color = palette.muted, fontSize = 12.sp) },
            shape = RoundedCornerShape(12.dp), colors = networkFieldColors()
        )
        if (query.length >= 2) {
            snap.apps.filter { it.pkg != context.packageName && it.pkg !in choice.bypassApps &&
                (it.name.contains(query, true) || it.pkg.contains(query, true)) }.take(6).forEach { app ->
                Row(Modifier.fillMaxWidth().clickable {
                    Blocklists.updateChoice(context) { it.copy(bypassApps = it.bypassApps + app.pkg) }
                    query = ""
                }.heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("+ " + app.name, color = palette.mint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        for (pkg in choice.bypassApps.sorted()) {
            RemovableRow(snap.apps.firstOrNull { it.pkg == pkg }?.name ?: pkg, isEn) {
                Blocklists.updateChoice(context) { it.copy(bypassApps = it.bypassApps - pkg) }
            }
        }
    }

    GlassCard(radius = 16.dp, padding = 16.dp) {
        SwitchRow(
            title = t("Захищати весь пристрій · експеримент", "Protect the whole device · experimental"),
            subtitle = t("Увесь трафік усіх програм (крім NetScope і програм без фільтрації) іде через фаєрвол. Списки діють для всіх. Локальна мережа (Chromecast, принтери) лишається поза фаєрволом. Може збільшити витрату батареї.",
                         "All traffic of every app (except NetScope and apps without filtering) goes through the firewall. Lists apply to all apps. The local network (casting, printers) stays outside. May increase battery use."),
            checked = settings.protectWholeDevice
        ) { on ->
            onUpdateSettings { it.copy(protectWholeDevice = on) }
            Firewall.reconfigure(context)
        }
        Text(
            if (settings.protectWholeDevice) t("Без цього режиму списки діють лише для програм під моніторингом.", "Without this mode lists apply only to monitored apps.")
            else t("Зараз списки діють лише для програм під моніторингом.", "Lists currently apply only to monitored apps."),
            color = palette.muted, fontSize = 11.sp
        )
    }

    Text(
        t("Браузери з власним «безпечним DNS» (DoH) обходять будь-яке DNS-блокування. Дані: HaGeZi DNS Blocklists, GPL-3.0.",
          "Browsers with their own “Secure DNS” (DoH) bypass any DNS blocking. Data: HaGeZi DNS Blocklists, GPL-3.0."),
        color = palette.muted, fontSize = 11.sp,
        modifier = Modifier.clickable {
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, "https://netscope.org.uk/blocklists".toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    )
}

@Composable
private fun SwitchRow(title: String, subtitle: String?, checked: Boolean, onChange: (Boolean) -> Unit) {
    val palette = LocalNetScopePalette.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            subtitle?.let { Text(it, color = palette.muted, fontSize = 12.sp) }
        }
        Switch(checked = checked, onCheckedChange = null)
    }
}

@Composable
private fun RemovableRow(label: String, isEn: Boolean, onRemove: () -> Unit) {
    val palette = LocalNetScopePalette.current
    val removeDesc = if (isEn) "Remove $label" else "Видалити $label"
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), fontFamily = FontFamily.Monospace, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Box(
            Modifier
                .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .semantics { contentDescription = removeDesc }
                .clickable(role = Role.Button, onClick = onRemove),
            contentAlignment = Alignment.Center
        ) {
            Text("×", color = palette.muted, fontSize = 18.sp)
        }
    }
}

/** "Ще → Ліцензії": data and code NetScope ships or downloads. */
@Composable
internal fun LicensesView(isEn: Boolean) {
    val context = LocalContext.current
    val palette = LocalNetScopePalette.current
    data class Item(val name: String, val license: String, val url: String, val asset: String?)
    val items = listOf(
        Item("HaGeZi DNS Blocklists", "GPL-3.0", "https://netscope.org.uk/blocklists", null),
        Item("DB-IP City Lite", "CC BY 4.0", "https://db-ip.com/", "db-ip.txt"),
        Item("gVisor", "Apache-2.0", "https://gvisor.dev/", "gvisor.dev_gvisor.txt"),
        Item("Go", "BSD-3-Clause", "https://go.dev/", "go.txt"),
        Item("golang.org/x/sys, x/time, x/exp", "BSD-3-Clause", "https://pkg.go.dev/golang.org/x", "golang.org_x_sys.txt"),
        Item("google/btree", "Apache-2.0", "https://github.com/google/btree", "github.com_google_btree.txt"),
        Item("OkHttp", "Apache-2.0", "https://square.github.io/okhttp/", null),
        Item("AndroidX, Jetpack Compose", "Apache-2.0", "https://developer.android.com/jetpack", null),
        Item("Kotlin", "Apache-2.0", "https://kotlinlang.org/", null),
    )
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(if (isEn) "Licences" else "Ліцензії", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        for (item in items) {
            HorizontalDivider(color = palette.panelBorder)
            Column(Modifier.fillMaxWidth().clickable {
                if (item.asset != null) open = if (open == item.asset) null else item.asset
                else runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, item.url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }.padding(vertical = 8.dp)) {
                Text(item.name, fontWeight = FontWeight.Medium)
                Text(item.license, color = palette.muted, fontSize = 12.sp)
                if (item.asset != null && open == item.asset) {
                    val text = remember(item.asset) {
                        runCatching { context.assets.open("licenses/${item.asset}").bufferedReader().readText() }.getOrDefault("")
                    }
                    Text(text, fontFamily = FontFamily.Monospace, fontSize = 10.sp, color = palette.muted)
                }
            }
        }
    }
}
