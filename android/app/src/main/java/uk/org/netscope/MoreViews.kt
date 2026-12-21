package uk.org.netscope

import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch

@Composable
fun MoreTabContent(
    vm: NetScopeViewModel,
    settings: UserSettings,
    onUpdateSettings: ((UserSettings) -> UserSettings) -> Unit,
    onClearHistory: () -> Unit,
    onLookupFavorite: (String) -> Unit
) {
    val palette = LocalNetScopePalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val isEn = settings.language == AppLanguage.EN

    var section by vm.moreTab // 0=Settings, 1=Outages, 2=Analytics, 3=Calc, 4=Guide
    var showDiskConsent by remember { mutableStateOf(false) }
    var showWhitelistDialog by remember { mutableStateOf(false) }
    var showImportDialog by remember { mutableStateOf(false) }
    var importJsonText by remember { mutableStateOf("") }
    val snap by vm.snapshot.collectAsStateWithLifecycle()

    var cidrInput by rememberSaveable { mutableStateOf("192.168.1.0/24") }
    var macInput by rememberSaveable { mutableStateOf("D4:CA:6D:11:22:33") }
    var macOnlineLoading by remember { mutableStateOf(false) }
    var macOnlineResult by remember { mutableStateOf<String?>(null) }
    var portFilter by rememberSaveable { mutableStateOf("") }
    val ownLastSpeed = remember(section) { SpeedEngine.loadHistory(context).firstOrNull() }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        unfocusedContainerColor = palette.pillBg,
        focusedContainerColor = palette.panelTop,
        unfocusedBorderColor = Color.Transparent,
        focusedBorderColor = palette.mint.copy(alpha = 0.4f)
    )

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val sections = if (isEn) listOf("Settings", "Outages", "Global analytics", "Calculators", "Guide", "Domain and country rules", "Blocklists", "Licences")
            else listOf("Налаштування", "Збої", "Глобальна аналітика", "Калькулятори", "Довідка", "Правила доменів і країн", "Списки блокування", "Ліцензії")
        if (LocalLayout.current.split) {
            Text(sections[section.coerceAtLeast(0)], fontWeight = FontWeight.SemiBold)
        } else if (section == -1) {
            GroupedMenu(sections, isEn) { section = it }
        } else {
            TextButton(onClick = { section = -1 }) { Text(if (isEn) "‹ More" else "‹ Ще") }
        }

        when (if (LocalLayout.current.split) section.coerceAtLeast(0) else section) {
            5 -> NetworkRulesView(isEn, snap)
            6 -> BlocklistsView(isEn, settings, snap, onUpdateSettings)
            7 -> LicensesView(isEn)
            0 -> {
                if (settings.favorites.isNotEmpty()) {
                    GlassCard(radius = 16.dp, padding = 16.dp) {
                        Text(if (isEn) "Favorites" else "Обране", Modifier.semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.Medium)
                        for (fav in settings.favorites) {
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 48.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    fav,
                                    color = palette.mint,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 13.sp,
                                    modifier = Modifier.weight(1f).clickable { onLookupFavorite(fav) }.padding(vertical = 12.dp)
                                )
                                Box(
                                    Modifier
                                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                        .semantics { contentDescription = if (isEn) "Remove $fav" else "Видалити $fav" }
                                        .clickable(role = Role.Button) {
                                            onUpdateSettings { it.copy(favorites = it.favorites - fav) }
                                        },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text("×", color = palette.muted, fontSize = 18.sp)
                                }
                            }
                        }
                    }
                }

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "Local VPN History" else "Локальна історія VPN", Modifier.semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.Medium)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Persist history on device" else "Зберігати історію на пристрої", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (settings.diskHistoryEnabled)
                                    (if (isEn) "Active: ${settings.detailRetentionDays}d details • ${settings.hourlyRetentionDays}d rollups"
                                    else "Активно: ${settings.detailRetentionDays} дн. деталей • ${settings.hourlyRetentionDays} дн. підсумків")
                                else (if (isEn) "Memory only (default)" else "Лише в пам’яті процесу (за замовчуванням)"),
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = settings.diskHistoryEnabled,
                            onCheckedChange = { wantDisk ->
                                if (wantDisk) showDiskConsent = true
                                else onUpdateSettings { it.copy(diskHistoryEnabled = false) }
                            }
                        )
                    }
                    GlassActionButton(
                        if (isEn) "Clear history (keep rules)" else "Очистити історію (правила лишаться)",
                        accent = false,
                        onClick = onClearHistory
                    )
                }

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "Firewall & System" else "Фаєрвол і система", Modifier.semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.Medium)
                    if (android.os.Build.VERSION.SDK_INT >= 37) LocalNetworkOption(isEn)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Auto-start after reboot" else "Автозапуск після перезавантаження", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (isEn) "Restores firewall on Android boot if rules and VPN consent exist."
                                else "Відновлює фаєрвол після старту Android, якщо є правила й дозвіл VPN.",
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = settings.autoStartOnBoot,
                            onCheckedChange = { on -> onUpdateSettings { it.copy(autoStartOnBoot = on) } }
                        )
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Show system apps" else "Показувати системні програми", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (isEn) "Includes background packages without launcher icon in Apps."
                                else "Додає фонові пакети без ярлика запуску у вкладку «Програми».",
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = settings.showSystemApps,
                            onCheckedChange = { on -> onUpdateSettings { it.copy(showSystemApps = on) } }
                        )
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Prompt on new installed apps" else "Сповіщати про нові програми", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (isEn) "Optional notification with Wi-Fi only / Block / Monitor buttons when a new app is installed."
                                else "Необов’язкове сповіщення зі швидкими кнопками «Лише Wi-Fi / Блок / Моніторинг» після встановлення нової програми.",
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = settings.notifyNewApps,
                            onCheckedChange = { on -> onUpdateSettings { it.copy(notifyNewApps = on) } }
                        )
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            if (isEn) "Screen-off block delay" else "Затримка блокування після вимкнення екрана",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium
                        )
                        val delays = listOf(0, 30, 60, 180)
                        val delayIdx = delays.indexOf(settings.screenOffDelaySec).coerceAtLeast(0)
                        Choices(
                            if (isEn) listOf("0s", "30s", "60s", "3m") else listOf("0 с", "30 с", "60 с", "3 хв"),
                            delayIdx
                        ) { idx -> onUpdateSettings { it.copy(screenOffDelaySec = delays[idx]) } }
                    }
                    HorizontalDivider(color = palette.panelBorder.copy(alpha = 0.5f))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GlassActionButton(
                            text = if (isEn) "Exceptions (${settings.whitelistExceptions.size})" else "Винятки (${settings.whitelistExceptions.size})",
                            accent = false,
                            modifier = Modifier.weight(1f),
                            onClick = { showWhitelistDialog = true }
                        )
                        GlassActionButton(
                            text = if (isEn) "Export JSON" else "Копія правил",
                            accent = false,
                            modifier = Modifier.weight(1f),
                            onClick = {
                                val json = RulesBackup.exportJson(context)
                                val send = Intent(Intent.ACTION_SEND).apply {
                                    type = "application/json"
                                    putExtra(Intent.EXTRA_SUBJECT, "NetScope Firewall Rules")
                                    putExtra(Intent.EXTRA_TEXT, json)
                                }
                                runCatching { context.startActivity(Intent.createChooser(send, "NetScope JSON")) }.onFailure { Toast.makeText(context, if (isEn) "Could not share rules" else "Не вдалося передати правила", Toast.LENGTH_SHORT).show() }
                            }
                        )
                    }
                    GlassActionButton(
                        text = if (isEn) "Import Rules from JSON" else "Імпортувати правила з JSON",
                        accent = false,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { importJsonText = ""; showImportDialog = true }
                    )
                }


                GlassCard(radius = 16.dp, padding = 16.dp) {
                    val sensory = LocalSensory.current
                    Text(if (isEn) "Sensory Comfort & Haptics" else "Сенсорний комфорт і тактильність", Modifier.semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.Medium)
                    Text(
                        if (isEn) "Control haptics & synthesized tactile clicks (respects phone Silent mode)."
                        else "Керуй вібровідгуком і делікатними кліками (поважає беззвучний режим смартфона).",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    Choices(
                        if (isEn) listOf("Silent", "Vibe", "Subtle", "Pro")
                        else listOf("Тиша", "Вібро", "Делікат.", "Pro"),
                        settings.sensoryMode.ordinal
                    ) { idx ->
                        val next = SensoryMode.entries[idx]
                        onUpdateSettings { it.copy(sensoryMode = next) }
                        sensory?.let {
                            it.settings = settings.copy(sensoryMode = next)
                            it.fire(SensoryEvent.CLOCK_TICK)
                        }
                    }
                    Choices(
                        if (isEn) listOf("Light", "Medium", "Crisp")
                        else listOf("Легка", "Середня", "Чітка"),
                        settings.hapticIntensity.ordinal
                    ) { idx ->
                        val next = HapticIntensity.entries[idx]
                        onUpdateSettings { it.copy(hapticIntensity = next) }
                        sensory?.let {
                            it.settings = settings.copy(hapticIntensity = next)
                            it.fire(SensoryEvent.GESTURE_THRESHOLD)
                        }
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Night Quiet (23:00–07:00)" else "Нічна тиша (23:00–07:00)", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (isEn) "Automatically mutes haptics and sounds at night."
                                else "Автоматично вимикає вібрацію і звуки вночі.",
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = settings.nightQuiet,
                            onCheckedChange = { on -> onUpdateSettings { it.copy(nightQuiet = on) } }
                        )
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(if (isEn) "Reduce motion" else "Мінімум анімацій", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(
                                if (isEn) "Keeps transitions crisp and minimal."
                                else "Зменшує зайві анімації переходів.",
                                color = palette.muted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = settings.reduceMotion,
                            onCheckedChange = { on -> onUpdateSettings { it.copy(reduceMotion = on) } }
                        )
                    }
                    Text(
                        if (isEn) "Test feedback" else "Перевірка відгуку",
                        color = palette.secondary,
                        fontSize = 13.sp
                    )
                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        maxItemsInEachRow = if (LocalLayout.current.font > 1.4f) 1 else 2) {
                        listOf(
                            (if (isEn) "Tick" else "Такт") to SensoryEvent.CLOCK_TICK,
                            (if (isEn) "Confirm" else "Підтвердження") to SensoryEvent.CONFIRM,
                            (if (isEn) "Reject" else "Відмова") to SensoryEvent.REJECT,
                            (if (isEn) "Heavy" else "Сильний") to SensoryEvent.HEAVY_CLICK
                        ).forEach { (lbl, ev) ->
                            Box(
                                Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .heightIn(min = 48.dp).background(palette.panelTop)
                                    .clickable { sensory?.fire(ev) }
                                    .padding(vertical = 8.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(lbl, color = palette.onSurface, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            }
                        }
                    }
                }

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    val sensory = LocalSensory.current
                    Text(if (isEn) "Appearance and language" else "Оформлення та мова", fontSize = 18.sp, fontWeight = FontWeight.Medium)
                    val themeLabel = when (settings.theme) {
                        ThemeMode.DARK -> if (isEn) "Dark OLED ▾" else "Темна OLED ▾"
                        ThemeMode.LIGHT -> if (isEn) "Light ▾" else "Світла ▾"
                        ThemeMode.SYSTEM -> if (isEn) "System ▾" else "Системна ▾"
                    }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable {
                                sensory?.fire(SensoryEvent.CLOCK_TICK)
                                val next = ThemeMode.entries[(settings.theme.ordinal + 1) % ThemeMode.entries.size]
                                onUpdateSettings { it.copy(theme = next) }
                            }
                            .padding(vertical = 8.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(if (isEn) "Theme" else "Тема інтерфейсу", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(palette.mintDeep)
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            Text(themeLabel, color = palette.mintBright, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    HorizontalDivider(color = palette.panelBorder.copy(alpha = 0.5f), thickness = 0.6.dp)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable {
                                sensory?.fire(SensoryEvent.CLOCK_TICK)
                                val next = AppLanguage.entries[(settings.language.ordinal + 1) % AppLanguage.entries.size]
                                onUpdateSettings { it.copy(language = next) }
                            }
                            .padding(vertical = 8.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(if (isEn) "Language" else "Мова", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .border(1.dp, palette.onSurface.copy(alpha = 0.16f), RoundedCornerShape(8.dp))
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            Text("${settings.language.label} ▾", color = palette.onSurface, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "Privacy & Licenses (v${BuildConfig.VERSION_NAME})" else "Приватність та ліцензії (v${BuildConfig.VERSION_NAME})", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        if (isEn) "• Packet payloads, passwords and full URLs are never stored. HTTPS is never decrypted."
                        else "• Вміст пакетів, паролі й повні URL не зберігаються. HTTPS не розшифровується.",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    Text(
                        if (isEn) "• Journal is excluded from Android cloud backups (allowBackup=false) and never uploaded automatically."
                        else "• Журнал виключено з резервних копій Android (allowBackup=false) і не надсилається на сервер автоматично.",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    Text(
                        if (isEn) "• Domains, IP and MAC addresses you enter in tools are sent to the NetScope server for the check. Speed test nodes (Cloudflare, speed.org.ua, Clouvider) see your IP."
                        else "• Домени, IP- та MAC-адреси, які ви вводите в інструментах, надсилаються на сервер NetScope для перевірки. Вузли спідтесту (Cloudflare, speed.org.ua, Clouvider) бачать вашу IP-адресу.",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    if (settings.apiBaseUrl != UserSettings.DEFAULT_API_BASE) Text(
                        if (isEn) "• Non-standard server: ${settings.apiBaseUrl}" else "• Нестандартний сервер: ${settings.apiBaseUrl}",
                        color = palette.warn,
                        fontSize = 12.sp
                    )
                    Text("• IP Geolocation by DB-IP.com (City Lite, CC BY 4.0). Engine: Go + gVisor (Apache-2.0).", color = palette.muted, fontSize = 12.sp)
                }
            }

            1 -> WebsiteOutagesSection(
                apiBaseUrl = settings.apiBaseUrl,
                isEn = isEn,
                fieldColors = fieldColors
            )

            2 -> WebsiteAnalyticsSection(
                vm = vm,
                apiBaseUrl = settings.apiBaseUrl,
                isEn = isEn,
                ownLastSpeed = ownLastSpeed,
                fieldColors = fieldColors
            )

            3 -> {
                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "IPv4 Subnet & CIDR Calculator" else "Калькулятор підмереж IPv4 і CIDR", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = cidrInput,
                        onValueChange = { cidrInput = it },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = { Text("192.168.1.0/24", color = palette.muted) },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors
                    )
                    val info = remember(cidrInput) { Calculators.parseIpv4Subnet(cidrInput) }
                    if (info == null) {
                        Text(if (isEn) "Enter valid IPv4 CIDR (e.g. 10.0.0.0/24)" else "Введіть коректний IPv4 CIDR, наприклад 10.0.0.0/24", color = palette.warn, fontSize = 13.sp)
                    } else {
                        Text("CIDR: ${info.cidr}", color = palette.mintBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                        Text("Mask: ${info.netmask}  •  Wildcard: ${info.wildcard}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Text("Hosts: ${info.firstHost} — ${info.lastHost}", fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Text("Broadcast: ${info.broadcast}  •  ${info.usableHosts} / ${info.totalAddresses}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        HorizontalDivider(color = palette.panelBorder)
                        Text("${if (isEn) "Class" else "Клас"} ${info.ipClass} • ${info.scope}", color = palette.muted, fontSize = 12.sp)
                        Text("INT: ${info.decimal}  •  HEX: ${info.hex}", fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Text("IPv6-mapped: ${info.ipv6Mapped}", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("BIN: ${info.binary}", color = palette.mint, fontFamily = FontFamily.Monospace, fontSize = 11.sp, modifier = Modifier.weight(1f))
                            Text(
                                if (isEn) "Copy BIN" else "Копіювати BIN",
                                color = palette.mintBright,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.clickable {
                                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                    cm?.setPrimaryClip(ClipData.newPlainText("BIN", info.binary))
                                    Toast.makeText(context, if (isEn) "BIN copied" else "BIN скопійовано", Toast.LENGTH_SHORT).show()
                                }.padding(start = 8.dp)
                            )
                        }
                    }
                }

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "MAC Address Vendor Lookup (OUI)" else "Виробник за MAC-адресою (OUI)", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = macInput,
                        onValueChange = { macInput = it; macOnlineResult = null },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = { Text("D4:CA:6D:11:22:33", color = palette.muted) },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors
                    )
                    val macRes = remember(macInput) { Calculators.lookupMacOffline(macInput) }
                    if (macRes != null) {
                        Text(
                            "${macRes.first}: ${macOnlineResult ?: macRes.second ?: (if (isEn) "Not in offline table" else "Немає в офлайн-довіднику")}",
                            color = palette.mint,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp
                        )
                    }
                    GlassActionButton(
                        text = if (macOnlineLoading) (if (isEn) "Searching OUI..." else "Пошук у базі OUI...") else (if (isEn) "Online OUI Lookup" else "Пошук в онлайн-базі OUI"),
                        accent = false,
                        enabled = !macOnlineLoading && macInput.isNotBlank(),
                        onClick = {
                            macOnlineLoading = true
                            scope.launch {
                                NetScopeApi.fetchMacVendor(settings.apiBaseUrl, macInput)
                                    .onSuccess { (_, vendor) ->
                                        macOnlineResult = vendor ?: (if (isEn) "Not found in public OUI database" else "Не знайдено в публічній базі OUI")
                                    }
                                    .onFailure { macOnlineResult = it.message }
                                macOnlineLoading = false
                            }
                        }
                    )
                }

                GlassCard(radius = 16.dp, padding = 16.dp) {
                    Text(if (isEn) "Network Port Reference" else "Довідник мережевих портів", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = portFilter,
                        onValueChange = { portFilter = it },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = { Text(if (isEn) "Search port or service (443, DNS)" else "Пошук порту або сервісу (443, DNS)", color = palette.muted) },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors
                    )
                    val matched = remember(portFilter) {
                        Calculators.commonPorts.filter {
                            portFilter.isBlank() ||
                                it.port.toString().contains(portFilter) ||
                                it.service.contains(portFilter, true) ||
                                it.protocol.contains(portFilter, true) ||
                                it.note.contains(portFilter, true)
                        }
                    }
                    for (p in matched) {
                        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                            Text("${p.port}/${p.protocol}", color = palette.mint, modifier = Modifier.width(96.dp), fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                            Text("${p.service} — ${p.note}", color = palette.muted, fontSize = 12.sp, modifier = Modifier.weight(1f))
                        }
                    }
                }
            }

            4 -> WebsiteGuideSection(apiBaseUrl = settings.apiBaseUrl, isEn = isEn)
        }
    }

    if (showWhitelistDialog) {
        val userApps = remember(snap.apps) { snap.apps.filter { !it.isSystem }.sortedBy { it.name.lowercase() } }
        AlertDialog(
            onDismissRequest = { showWhitelistDialog = false },
            containerColor = palette.panel,
            title = { Text(if (isEn) "Whitelist Exceptions" else "Білий список винятків") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        if (isEn) "Checked apps will never be blocked by Strict mode or Network Isolation."
                        else "Позначені програми ніколи не блокуватимуться у «Суворому» режимі та «Ізоляції мережі».",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp)) {
                        items(userApps, key = { it.pkg }) { app ->
                            val checked = app.pkg in settings.whitelistExceptions
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        onUpdateSettings {
                                            val next = if (checked) it.whitelistExceptions - app.pkg else it.whitelistExceptions + app.pkg
                                            it.copy(whitelistExceptions = next)
                                        }
                                    }
                                    .padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Checkbox(checked = checked, onCheckedChange = { want ->
                                    onUpdateSettings {
                                        val next = if (want) it.whitelistExceptions + app.pkg else it.whitelistExceptions - app.pkg
                                        it.copy(whitelistExceptions = next)
                                    }
                                })
                                Column(Modifier.weight(1f)) {
                                    Text(app.name, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(app.pkg, color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = { GlassActionButton(if (isEn) "Done" else "Готово", onClick = { showWhitelistDialog = false }) }
        )
    }

    if (showImportDialog) {
        AlertDialog(
            onDismissRequest = { showImportDialog = false },
            containerColor = palette.panel,
            title = { Text(if (isEn) "Import Rules JSON" else "Імпорт правил із JSON") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        if (isEn) "Paste previously exported NetScope JSON backup below. Existing app rules will be replaced."
                        else "Вставте раніше експортований JSON NetScope нижче. Поточні правила програм будуть замінені.",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    OutlinedTextField(
                        value = importJsonText,
                        onValueChange = { importJsonText = it },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp, max = 220.dp),
                        placeholder = { Text("{\"version\": 1, \"appRules\": {...}}", color = palette.muted, fontSize = 11.sp) },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors
                    )
                }
            },
            confirmButton = {
                GlassActionButton(
                    if (isEn) "Import" else "Імпортувати",
                    enabled = importJsonText.isNotBlank(),
                    onClick = {
                        RulesBackup.importJson(context, importJsonText)
                            .onSuccess { res ->
                                vm.refresh()
                                if (Firewall.state.value.active) {
                                    runCatching { context.startForegroundService(Intent(context, Firewall::class.java).setAction(Firewall.REFRESH)) }.onFailure { Toast.makeText(context, if (isEn) "Restart the firewall" else "Перезапустіть фаєрвол", Toast.LENGTH_LONG).show() }
                                }
                                Toast.makeText(
                                    context,
                                    if (isEn) "Imported: ${res.appRulesCount} apps, ${res.domainRulesCount} domains, ${res.countryRulesCount} countries"
                                    else "Імпортовано: ${res.appRulesCount} прогр., ${res.domainRulesCount} дом., ${res.countryRulesCount} країн",
                                    Toast.LENGTH_LONG
                                ).show()
                                showImportDialog = false
                            }
                            .onFailure {
                                Toast.makeText(context, (if (isEn) "Import error: " else "Помилка імпорту: ") + (it.message ?: "JSON"), Toast.LENGTH_LONG).show()
                            }
                    }
                )
            },
            dismissButton = { TextButton(onClick = { showImportDialog = false }) { Text(if (isEn) "Cancel" else "Скасувати") } }
        )
    }

    if (showDiskConsent) {
        AlertDialog(
            onDismissRequest = { showDiskConsent = false },
            containerColor = palette.panel,
            title = { Text(if (isEn) "Enable local history?" else "Увімкнути локальну історію?") },
            text = {
                Text(
                    if (isEn)
                        "Allowed and blocked flow metadata (time, app, network, IP, IP country, visible TLS/QUIC/DNS name and bytes) will be stored locally in SQLite.\n\n• Flow details: 7 days\n• Hourly rollups: 30 days\n• Payloads, full URLs and passwords are never stored."
                    else
                        "Метадані дозволених і заблокованих потоків (час, програма, мережа, IP, країна IP, видиме ім’я TLS/QUIC/DNS та обсяг байтів) зберігатимуться лише на цьому пристрої в локальній БД SQLite.\n\n• Деталі потоків: 7 днів\n• Погодинні підсумки: 30 днів\n• Вміст пакетів, повні URL і паролі не зберігаються.\n• Дані виключені з хмарних бекапів і ніколи не надсилаються на сервер автоматично."
                )
            },
            confirmButton = {
                GlassActionButton(if (isEn) "Enable" else "Увімкнути", onClick = {
                    showDiskConsent = false
                    onUpdateSettings { it.copy(diskHistoryEnabled = true) }
                })
            },
            dismissButton = { TextButton(onClick = { showDiskConsent = false }) { Text(if (isEn) "Cancel" else "Скасувати") } }
        )
    }
}

@androidx.annotation.RequiresApi(37)
@Composable
private fun LocalNetworkOption(en: Boolean) {
    val context = LocalContext.current
    val permission = android.Manifest.permission.ACCESS_LOCAL_NETWORK
    fun granted() = context.checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED
    var allowed by remember { mutableStateOf(granted()) }
    var denied by rememberSaveable { mutableStateOf(false) }
    val request = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission()
    ) {
        allowed = it
        denied = !it
    }
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
        allowed = granted()
        if (allowed) denied = false
    }
    Spacer(Modifier.height(12.dp))
    Text(if (en) "Local network access" else "Доступ до локальної мережі", fontSize = 14.sp,
        fontWeight = FontWeight.Medium)
    Text(if (en) "Optional. Allows NetScope to forward connections from monitored apps to local devices such as printers and home servers."
        else "Необов’язково. Дозволяє NetScope передавати з’єднання програм під моніторингом до принтерів, домашніх серверів та інших пристроїв у локальній мережі.",
        fontSize = 12.sp, color = LocalNetScopePalette.current.muted)
    TextButton(onClick = {
        if (allowed || denied) context.startActivity(android.content.Intent(
            android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            android.net.Uri.fromParts("package", context.packageName, null)))
        else request.launch(permission)
    }) {
        Text(when {
            allowed -> if (en) "Allowed · Manage" else "Дозволено · Керувати"
            denied -> if (en) "Open app settings" else "Відкрити налаштування програми"
            else -> if (en) "Allow local access" else "Дозволити локальний доступ"
        })
    }
}

@Composable
internal fun MoreMenu(vm: NetScopeViewModel, isEn: Boolean) {
    var section by vm.moreTab
    val palette = LocalNetScopePalette.current
    Column(Modifier.width(244.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val sections = if (isEn) listOf("Settings", "Outages", "Global analytics", "Calculators", "Guide", "Domain and country rules", "Blocklists", "Licences")
            else listOf("Налаштування", "Збої", "Глобальна аналітика", "Калькулятори", "Довідка", "Правила доменів і країн", "Списки блокування", "Ліцензії")
        GroupedMenu(sections, isEn, section.coerceAtLeast(0)) { section = it }
    }
}

@Composable
private fun GroupedMenu(labels: List<String>, en: Boolean, selected: Int? = null, open: (Int) -> Unit) {
    val p = LocalNetScopePalette.current
    val titles = if (en) listOf("Management","Network tools","Help") else listOf("Керування","Мережеві інструменти","Допомога")
    listOf(listOf(0,5,6), listOf(3,1,2), listOf(4,7)).forEachIndexed { group, indices ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(titles[group], Modifier.padding(top = 4.dp), color = p.secondary, fontSize = 14.sp,
                fontWeight = FontWeight.Medium)
            val shape = RoundedCornerShape(16.dp)
            Column(Modifier.fillMaxWidth().clip(shape).background(p.panel).border(1.dp, p.panelBorder, shape)) {
                indices.forEachIndexed { i, index ->
                    if (i > 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = p.panelBorder)
                    val active = index == selected
                    Row(Modifier.fillMaxWidth().background(if (active) p.panelTop else Color.Transparent)
                        .clickable { open(index) }.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(labels[index], Modifier.weight(1f), color = if (active) p.mint else p.onSurface,
                            fontSize = 15.sp, lineHeight = 20.sp)
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(20.dp), tint = p.muted)
                    }
                }
            }
        }
    }
}
