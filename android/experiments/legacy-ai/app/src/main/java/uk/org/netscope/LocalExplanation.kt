package uk.org.netscope

import android.content.res.AssetManager
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import kotlinx.coroutines.*
import org.tensorflow.lite.Interpreter
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest

// Word-level conditional language model. Input = 6 context bits and two previous words.
internal class WordGenerator(private val assets: AssetManager) : AutoCloseable {
    private fun lines(name: String) = assets.open("explain_v1.$name").bufferedReader().use { it.readLines() }
    private val vocabulary = lines("vocab")
    private val checks = lines("sha256")
    private val buffer = assets.open("explain_v1.tflite").use {
        val data = it.readBytes()
        ByteBuffer.allocateDirect(data.size).order(ByteOrder.nativeOrder()).apply {
            put(data)
            rewind()
        }
    }
    private val runtime = Interpreter(buffer, Interpreter.Options().setNumThreads(1))

    suspend fun generate(code: Int): String {
        require(code in 1..63 && code and 15 != 0)
        val n = vocabulary.size
        val input = FloatArray(6 + n * 2)
        val scores = arrayOf(FloatArray(n))
        var previous = 0
        var older = 0
        val words = mutableListOf<String>()
        repeat(64) {
            currentCoroutineContext().ensureActive()
            input.fill(0f)
            for (i in 0..5) input[i] = if ((code and (1 shl i)) != 0) 1f else -1f
            input[6 + previous] = 2f
            input[6 + n + older] = 2f
            runtime.run(arrayOf(input), scores)
            val token = scores[0].indices.maxBy { scores[0][it] }
            check(scores[0][token] in .9f..1f)
            if (token == 0) {
                val text = words.joinToString(" ")
                // Only display a reviewed sequence for this exact language and event context.
                val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
                check(digest.toHexString() == checks[code])
                return text
            }
            words.add(vocabulary[token])
            older = previous
            previous = token
        }
        error("Missing end token")
    }

    override fun close() = runtime.close()
}

internal suspend fun nanoText(input: ExplanationInput): String? {
    val client = Generation.getClient()
    return try {
        val available = withTimeoutOrNull(2500) { client.checkStatus() } == FeatureStatus.AVAILABLE
        if (!available) null else withTimeoutOrNull(12000) {
            client.generateContent(input.prompt()).candidates.firstOrNull()?.text?.trim()
        }
    } finally {
        client.close()
    }
}

private suspend fun optionalText(generate: suspend () -> String?): String? = try {
    generate()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
} catch (_: LinkageError) {
    null
}

internal suspend fun explain(
    input: ExplanationInput,
    assets: AssetManager,
    nano: suspend (ExplanationInput) -> String? = ::nanoText
): Explanation = withContext(Dispatchers.Default) {
    val generated = optionalText { nano(input) }?.takeIf(input::acceptable)
    if (generated != null) return@withContext Explanation(generated, ExplanationSource.NANO)
    ensureActive()
    val local = optionalText { WordGenerator(assets).use { it.generate(input.code) } }
    if (local != null) Explanation(local, ExplanationSource.LOCAL)
    else Explanation(input.basic(), ExplanationSource.BASIC)
}
