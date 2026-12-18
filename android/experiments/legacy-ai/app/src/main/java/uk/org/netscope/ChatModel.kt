package uk.org.netscope

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

internal const val MODEL_BYTES = 1107409472L
private const val SHA256 = "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897"
private const val MODEL_URL = "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf"

internal class ChatModel(context: Context) {
    private val storage = context.getSystemService(android.os.storage.StorageManager::class.java)
    val file = File(context.noBackupFilesDir, "qwen3-1.7b-q4.gguf")
    private val partial = File(context.noBackupFilesDir, "qwen3.partial")
    private val staged = context.getExternalFilesDir(null)?.let { File(it, "qwen3.install") }
    val installed get() = file.length() == MODEL_BYTES
    val canImport get() = staged?.length() == MODEL_BYTES

    suspend fun install(importOnly: Boolean, progress: (Int) -> Unit) = withContext(Dispatchers.IO) {
        if (installed) return@withContext
        partial.delete()
        val volume = storage.getUuidForPath(file.parentFile!!)
        check(storage.getAllocatableBytes(volume) > MODEL_BYTES + 100_000_000L)
        try {
            if (importOnly) {
                check(canImport)
                staged!!.inputStream().use { copyVerified(it, progress) }
                staged.delete()
            } else {
                val client = OkHttpClient.Builder().readTimeout(45, TimeUnit.SECONDS)
                    .followSslRedirects(false).build()
                val request = Request.Builder().url(MODEL_URL).build()
                client.newCall(request).execute().use { response ->
                    check(response.isSuccessful)
                    copyVerified(response.body.byteStream(), progress)
                }
            }
        } finally {
            partial.delete()
        }
        Unit
    }

    private suspend fun copyVerified(input: InputStream, progress: (Int) -> Unit) {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(256 * 1024)
        var total = 0L
        var last = -1
        partial.outputStream().use { output ->
            while (true) {
                currentCoroutineContext().ensureActive()
                val count = input.read(buffer)
                if (count < 0) break
                total += count
                check(total <= MODEL_BYTES)
                digest.update(buffer, 0, count)
                output.write(buffer, 0, count)
                val percent = (100L * total / MODEL_BYTES).toInt()
                if (percent != last) {
                    last = percent
                    progress(percent)
                }
            }
        }
        currentCoroutineContext().ensureActive()
        check(total == MODEL_BYTES && digest.digest().toHexString() == SHA256)
        check(partial.renameTo(file))
    }
}

internal object ChatNative {
    private external fun accelerated(): Boolean
    init {
        System.loadLibrary("netscope_cpu")
        if (accelerated()) {
            try { System.loadLibrary("netscope_fast") }
            catch (_: UnsatisfiedLinkError) { System.loadLibrary("netscope_chat") }
        } else System.loadLibrary("netscope_chat")
    }
    external fun generate(path: String, prompt: ByteArray, limit: Int, sink: TokenSink): Int
}

// JNI passes bytes because one token can end in the middle of a UTF-8 sequence.
internal class TokenSink(private val onToken: (ByteArray) -> Boolean) {
    fun emit(piece: ByteArray): Boolean = onToken(piece)
}
