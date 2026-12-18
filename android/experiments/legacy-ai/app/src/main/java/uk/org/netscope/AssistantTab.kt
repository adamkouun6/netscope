package uk.org.netscope

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle

@Composable
internal fun AssistantTab(ai: NetworkAssistant, data: Snapshot, period: Period, en: Boolean, openAlerts: () -> Unit) {
    val state by ai.state.collectAsStateWithLifecycle()
    var section by rememberSaveable { mutableIntStateOf(0) }
    val focus = LocalFocusManager.current
    LaunchedEffect(ai) { ai.importStaged(en) }
    DisposableEffect(ai) { onDispose { ai.pauseChat() } }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { ai.pauseChat() }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SlimUnderlinedTabs(if (en) listOf("Chat", "Analytics", "Settings")
            else listOf("Чат", "Аналітика", "Налаштування"), section) {
            focus.clearFocus()
            section = it
        }
        when (section) {
            0 -> ChatPanel(ai, state, data, period, en)
            1 -> AnalyticsPanel(state, data, en, openAlerts)
            else -> SettingsPanel(ai, state, en)
        }
    }
}

@Composable
private fun ModelCard(ai: NetworkAssistant, state: ChatState, en: Boolean) {
    val palette = LocalNetScopePalette.current
    var confirm by remember { mutableStateOf(false) }
    GlassCard {
        Text("Qwen3 1.7B  •  Q4_K_M", fontWeight = FontWeight.Bold, fontSize = 17.sp)
        Text(if (en) "On-device chat • 1.11 GB • CPU" else "Чат на пристрої • 1,11 ГБ • CPU",
            color = palette.mint, fontSize = 13.sp)
        Spacer(Modifier.height(8.dp))
        val progress = state.progress
        when {
            progress != null -> {
                Text(if (en) "Preparing model • $progress%" else "Підготовка моделі • $progress%")
                LinearProgressIndicator(progress = { progress / 100f }, modifier = Modifier.fillMaxWidth())
                TextButton(onClick = ai::stop) { Text(if (en) "Cancel" else "Скасувати") }
            }
            state.ready -> TextButton(onClick = { confirm = true }, enabled = !state.busy) {
                Text(if (en) "Remove chat model" else "Видалити модель чату", color = palette.warn)
            }
            else -> {
                Text(if (en) "Download once from Hugging Face over Wi-Fi. Messages stay on your phone. Traffic monitoring works independently."
                    else "Радимо завантажити з Hugging Face через Wi-Fi. Повідомлення залишаються на телефоні. Моніторинг працює незалежно від чату.",
                    color = palette.muted, fontSize = 14.sp)
                Spacer(Modifier.height(10.dp))
                GlassActionButton(if (en) "Download • 1.11 GB" else "Завантажити • 1,11 ГБ", { ai.install(en) })
            }
        }
        if (!state.ready) state.error?.let { Text(it, color = palette.warn) }
    }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false },
        title = { Text(if (en) "Remove Qwen3?" else "Видалити Qwen3?") },
        text = { Text(if (en) "The chat and model file will be removed. Alerts and firewall rules will stay."
            else "Діалог і файл моделі буде видалено. Сповіщення та правила залишаться.") },
        confirmButton = { TextButton(onClick = { confirm = false; ai.remove(en) }) { Text(if (en) "Remove" else "Видалити") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text(if (en) "Cancel" else "Скасувати") } })
}

@Composable
private fun ChatPanel(ai: NetworkAssistant, s: ChatState, data: Snapshot, period: Period, en: Boolean) {
    val palette = LocalNetScopePalette.current
    var draft by remember { mutableStateOf("") }
    val list = rememberLazyListState()
    val focus = LocalFocusManager.current
    fun send(text: String) {
        if (text.isBlank() || s.busy || !s.ready) return
        ai.ask(text, data, period, en)
        draft = ""
        focus.clearFocus()
    }
    if (!s.ready) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(if (en) "Your network assistant" else "Ваш мережевий асистент",
                fontWeight = FontWeight.Bold, fontSize = 21.sp)
            ModelCard(ai, s, en)
        }
        return
    }
    LaunchedEffect(s.turns, s.question, s.stream) {
        if (s.busy || s.turns.isNotEmpty()) list.scrollToItem(s.turns.size + if (s.busy) 1 else 0)
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Qwen3 1.7B", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(when {
                    !s.options.useContext -> if (en) "Local • No network context" else "Локально • Без даних мережі"
                    s.options.appNames -> if (en) "Local • App names included" else "Локально • З назвами програм"
                    else -> if (en) "Local • Network summary" else "Локально • Зведення мережі"
                }, fontSize = 12.sp, color = palette.mint)
            }
            if (s.turns.isNotEmpty() || s.error != null) TextButton(enabled = !s.busy, onClick = ai::clear) {
                Text(if (en) "Clear chat" else "Очистити чат")
            }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list,
            contentPadding = PaddingValues(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                if (s.turns.isEmpty() && !s.busy) {
                    GlassCard {
                        Text(if (en) "What would you like to check?" else "Що хочете перевірити?",
                            fontWeight = FontWeight.Bold, fontSize = 19.sp)
                        Text(if (en) "Ask in your own words. I can suggest checks and explain traffic. You control the rules."
                            else "Запитайте своїми словами. Я можу пояснити трафік і порадити, що перевірити. Правила змінюєте ви.",
                            color = palette.muted, fontSize = 14.sp)
                        val prompts = if (en) listOf("How is my phone connected?", "Why does my Wi-Fi slow down?", "How can I reduce mobile data use?")
                            else listOf("Яке в мене зараз підключення?", "Чому сповільнюється Wi-Fi?", "Як зменшити витрати мобільного трафіку?")
                        for (prompt in prompts) TextButton(onClick = { send(prompt) }) { Text(prompt) }
                    }
                }
            }
            items(s.turns) { turn -> ChatTurn(turn.question, turn.answer, en) }
            if (s.busy) item { ChatTurn(s.question, s.stream, en) }
            s.error?.let { message -> item { Text(message, color = palette.warn) } }
            item { Text(if (en) "Answers may be inaccurate. Chat is kept in memory only."
                else "Можливі помилки. Чат зберігається лише в пам’яті застосунку.", color = palette.muted, fontSize = 12.sp) }
        }
        Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = draft, onValueChange = { draft = it.take(700) }, modifier = Modifier.weight(1f),
                placeholder = { Text(if (en) "Ask NetScope" else "Запитайте NetScope") },
                shape = RoundedCornerShape(20.dp), maxLines = 3,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { send(draft) }))
            if (s.busy) TextButton(onClick = ai::stop) { Text(if (en) "Stop" else "Стоп") }
            else FilledIconButton(onClick = { send(draft) }, enabled = draft.isNotBlank(), modifier = Modifier.size(48.dp)) {
                Icon(Icons.AutoMirrored.Filled.Send, if (en) "Send" else "Надіслати")
            }
        }
    }
}

@Composable
private fun ChatTurn(question: String, answer: String, en: Boolean) {
    val p = LocalNetScopePalette.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(question, Modifier.align(Alignment.End).background(p.mintDeep, RoundedCornerShape(16.dp)).padding(12.dp))
        Text("NetScope AI", color = p.mint, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        if (answer.isBlank()) {
            LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(if (en) "Reading your question…" else "Опрацьовую запитання…", fontSize = 13.sp)
        } else SelectionContainer { Text(answer, lineHeight = 22.sp, fontSize = 15.sp) }
    }
}

@Composable
private fun AnalyticsPanel(state: ChatState, data: Snapshot, en: Boolean, open: () -> Unit) {
    val p = LocalNetScopePalette.current
    val stats = state.stats
    val enabled by BehaviorStore.enabled.collectAsStateWithLifecycle()
    val profiles by BehaviorStore.profiles.collectAsStateWithLifecycle()
    val events by BehaviorStore.alerts.collectAsStateWithLifecycle()
    val active by BehaviorStore.eligible.collectAsStateWithLifecycle()
    val modelState by BehaviorStore.modelState.collectAsStateWithLifecycle()
    val current = profiles.filterKeys { data.installs[it.pkg] == it.installed }
    val trained = current.values.count { it.samples.size >= WARMUP }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        GlassCard {
            Text(if (en) "Chat session" else "Сеанс чату", fontWeight = FontWeight.Bold, fontSize = 17.sp)
            Text(if (en) "${stats.answers} answers • ${stats.tokens} tokens" else "Відповідей — ${stats.answers} • Токенів — ${stats.tokens}", color = p.mint)
            if (stats.answers > 0) {
                val speed = "%.1f".format(stats.rate)
                Text(if (en) "Last answer • $speed tokens/s" else "Остання відповідь • $speed токенів/с")
                Text(if (en) "First token ${stats.firstMs} ms • Total ${stats.lastMs} ms"
                    else "Перший токен за ${stats.firstMs} мс • Усього ${stats.lastMs} мс", fontSize = 13.sp, color = p.muted)
            }
        }
        GlassCard {
            Text(if (en) "Behavior profiles" else "Профілі поведінки", fontWeight = FontWeight.Bold, fontSize = 17.sp)
            if (!enabled) Text(if (en) "Enable adaptive analysis in AI settings." else "Увімкніть адаптивний аналіз у налаштуваннях AI.", color = p.muted)
            else {
                Text(if (en) "Monitoring ${active.size} apps • $trained of ${current.size} profiles ready"
                    else "Під аналізом — ${active.size} • Готові профілі — $trained з ${current.size}", color = p.mint)
                Text(when (modelState) {
                    ModelState.READY -> if (en) "LiteRT • Last analysis succeeded" else "LiteRT • Аналіз успішний"
                    ModelState.WAITING -> if (en) "LiteRT • Waiting for data" else "LiteRT • Очікуємо даних"
                    ModelState.FALLBACK -> if (en) "Statistics only" else "Лише статистика"
                })
                Text(if (en) "Combined spikes ${events.count { it.compound }} • Expected ${events.count { it.applies(System.currentTimeMillis()) }}"
                    else "Комбіновані сплески — ${events.count { it.compound }} • Очікувані — ${events.count { it.applies(System.currentTimeMillis()) }}",
                    color = p.muted, fontSize = 13.sp)
                current.entries.sortedByDescending { it.value.samples.lastOrNull()?.time }.take(5).forEach { (key, profile) ->
                    val count = profile.samples.size.coerceAtMost(WARMUP)
                    val name = data.apps.find { it.pkg == key.pkg }?.name ?: key.pkg
                    Text("$name • ${key.link.displayName(en)} • $count/$WARMUP", fontSize = 13.sp, modifier = Modifier.padding(top = 10.dp))
                    LinearProgressIndicator(progress = { count.toFloat() / WARMUP }, modifier = Modifier.fillMaxWidth())
                }
            }
        }
        if (enabled) AlertSummary(en, open)
    }
}

@Composable
private fun SettingsPanel(ai: NetworkAssistant, state: ChatState, en: Boolean) {
    val opt = state.options
    val nano by ai.preferNano.collectAsStateWithLifecycle()
    val p = LocalNetScopePalette.current
    Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ModelCard(ai, state, en)
        GlassCard {
            Text(if (en) "Personalization" else "Персоналізація", fontSize = 17.sp, fontWeight = FontWeight.Bold)
            ChatSwitch(if (en) "Network summary" else "Зведення мережі", opt.useContext, !state.busy) {
                ai.options(opt.copy(useContext = it, appNames = opt.appNames && it))
            }
            ChatSwitch(if (en) "Include app names" else "Додавати назви програм", opt.appNames, opt.useContext && !state.busy) {
                ai.options(opt.copy(appNames = it))
            }
            ChatSwitch(if (en) "Remember last 3 turns" else "Пам’ятати останні 3 обміни", opt.rememberTurns, !state.busy) {
                ai.options(opt.copy(rememberTurns = it))
            }
            Text(if (en) "Changing these switches clears the chat. The summary uses network, firewall, usage and alert counts. IPs and domains are excluded."
                else "Зміна цих перемикачів очищає чат. Зведення містить стан мережі, фаєрвола, витрати й кількість подій. IP і домени не додаються.",
                fontSize = 12.sp, color = p.muted)
            Text(if (en) "Answer limit in tokens" else "Межа відповіді в токенах", fontSize = 14.sp, modifier = Modifier.padding(top = 12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(96,160,320).forEach { n ->
                    FilterChip(selected = opt.maxTokens == n, onClick = { ai.options(opt.copy(maxTokens = n)) },
                        label = { Text(n.toString()) }, enabled = !state.busy)
                }
            }
        }
        GlassCard {
            Text(if (en) "Event explanations" else "Пояснення подій", fontWeight = FontWeight.Bold)
            ChatSwitch(if (en) "Use Gemini Nano if available" else "Gemini Nano за наявності", nano, true, ai::setNano)
            Text(if (en) "The built-in LiteRT model works without the chat download."
                else "Вбудована модель LiteRT працює й без завантаження чату.", fontSize = 12.sp, color = p.muted)
        }
        BehaviorSettings(en)
    }
}

@Composable
private fun ChatSwitch(label: String, checked: Boolean, enabled: Boolean, update: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), fontSize = 14.sp)
        Switch(checked, update, enabled = enabled)
    }
}
