package uk.org.netscope

import android.app.Application
import android.os.SystemClock
import androidx.core.content.edit
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

internal data class ChatStats(val answers: Int = 0, val tokens: Int = 0, val lastMs: Long = 0,
    val firstMs: Long = 0, val rate: Float = 0f)
internal data class ChatState(
    val ready: Boolean, val options: ChatOptions, val turns: List<Exchange> = emptyList(),
    val question: String = "", val stream: String = "", val error: String? = null,
    val progress: Int? = null, val stats: ChatStats = ChatStats()
) {
    val busy get() = progress != null || question.isNotEmpty()
}

internal class NetworkAssistant(private val app: Application, private val scope: CoroutineScope) {
    private val model = ChatModel(app)
    private val prefs = app.getSharedPreferences("chat_options", 0)
    val state = MutableStateFlow(ChatState(model.installed, ChatOptions(
        prefs.getBoolean("context", true), prefs.getBoolean("names", false),
        prefs.getBoolean("memory", true), prefs.getInt("tokens", 160).coerceIn(64, 320))))
    private var task: Job? = null
    val preferNano = MutableStateFlow(prefs.getBoolean("nano", true))

    fun setNano(on: Boolean) {
        prefs.edit { putBoolean("nano", on) }
        preferNano.value = on
    }

    fun options(value: ChatOptions) {
        if (state.value.busy) return
        val before = state.value.options
        if (before.useContext != value.useContext || before.appNames != value.appNames ||
            before.rememberTurns != value.rememberTurns) clear()
        state.update { it.copy(options = value) }
        prefs.edit {
            putBoolean("context", value.useContext)
            putBoolean("names", value.appNames)
            putBoolean("memory", value.rememberTurns)
            putInt("tokens", value.maxTokens)
        }
    }

    fun importStaged(en: Boolean) {
        if (!model.installed && model.canImport) install(en, importOnly = true)
    }

    fun install(en: Boolean, importOnly: Boolean = false) {
        if (state.value.busy || state.value.ready) return
        state.update { it.copy(progress = 0, error = null) }
        task = scope.launch {
            try {
                model.install(importOnly) { pct -> state.update { it.copy(progress = pct) } }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                state.update { it.copy(error = if (en) "Could not verify or save the model. Check storage and connection."
                    else "Не вдалося перевірити або зберегти модель. Перевірте вільне місце та з’єднання.") }
            } finally {
                state.update { it.copy(progress = null, ready = model.installed) }
            }
        }
    }

    fun remove(en: Boolean) {
        if (state.value.busy) return
        if (model.file.delete() || !model.file.exists()) {
            clear()
            state.update { it.copy(ready = false) }
        } else state.update { it.copy(error = if (en) "Could not delete file" else "Не вдалося видалити файл") }
    }

    fun clear() {
        task?.cancel()
        state.update { it.copy(turns = emptyList(), stream = "", error = null, stats = ChatStats()) }
    }

    fun stop() { task?.cancel() }
    fun pauseChat() { if (state.value.question.isNotEmpty()) stop() }

    fun ask(raw: String, data: Snapshot, period: Period, en: Boolean) {
        val question = raw.trim().take(700)
        val start = state.value
        if (start.busy || !start.ready || question.isEmpty()) return
        val opt = start.options
        state.update { it.copy(question = question, stream = "", error = null) }
        task = scope.launch {
            try {
                val result = withContext(Dispatchers.Default) {
                    val facts = if (!opt.useContext) "" else networkFacts(RadioDiagnostics.capture(app),
                        Firewall.state.value, data, period, BehaviorStore.alerts.value, opt.appNames, en)
                    val history = if (opt.rememberTurns) start.turns else emptyList()
                    val begin = SystemClock.elapsedRealtime()
                    var first = 0L
                    var last = 0L
                    val context = currentCoroutineContext()
                    val out = ByteArrayOutputStream()
                    val sink = TokenSink { bytes ->
                        if (context.isActive && bytes.isNotEmpty()) {
                            out.write(bytes)
                            val now = SystemClock.elapsedRealtime()
                            if (first == 0L) first = now
                            if (now - last >= 80) {
                                last = now
                                val text = out.toString("UTF-8").trimEnd('�').trimStart()
                                state.update { it.copy(stream = text) }
                            }
                        }
                        context.isActive
                    }
                    var count = -2
                    for (n in minOf(history.size, 3) downTo 0) {
                        ensureActive()
                        val prompt = chatPrompt(question, history.takeLast(n), facts, en)
                        count = ChatNative.generate(model.file.path, prompt.toByteArray(), opt.maxTokens, sink)
                        if (count != -2) break
                    }
                    ensureActive()
                    val end = SystemClock.elapsedRealtime()
                    val answer = out.toString("UTF-8").trimEnd('�').trim()
                    check(count > 0 && answer.isNotBlank())
                    val stats = ChatStats(start.stats.answers + 1, start.stats.tokens + count,
                        end - begin, first - begin, (count - 1) * 1000f / (end - first).coerceAtLeast(1))
                    Exchange(question, answer + if (count == opt.maxTokens) "…" else "") to stats
                }
                state.update { it.copy(turns = (it.turns + result.first).takeLast(24), stats = result.second) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: LinkageError) {
                state.update { it.copy(error = if (en) "Chat engine unavailable" else "Рушій чату недоступний") }
            } catch (_: Exception) {
                state.update { it.copy(error = if (en) "Generation failed. Try a shorter question or reload the model."
                    else "Генерація не вдалася. Спробуйте коротше запитання або завантажте модель повторно.") }
            } finally {
                state.update { it.copy(question = "", stream = "") }
            }
        }
    }
}
