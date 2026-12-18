package uk.org.netscope

import android.content.res.AssetManager
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.tensorflow.lite.Interpreter

internal enum class ModelState { WAITING, READY, FALLBACK }

internal class LiteRtDetector(assets: AssetManager) : AutoCloseable {
    private val model = assets.open("compound_v1.tflite").use {
        val bytes = it.readBytes()
        ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).apply {
            put(bytes)
            rewind()
        }
    }
    private val runtime = Interpreter(model, Interpreter.Options().setNumThreads(1))
    private val output = arrayOf(FloatArray(1))

    fun predict(features: FloatArray): Float {
        runtime.run(arrayOf(features), output)
        return output[0][0]
    }

    override fun close() = runtime.close()
}

internal fun scoreBatch(
    profiles: Map<ProfileKey, Profile>, keys: Set<ProfileKey>,
    assets: AssetManager
): Pair<Map<ProfileKey, Profile>, ModelState> {
    var detector: LiteRtDetector? = null
    try {
        val updated = profiles.toMutableMap()
        for (key in keys) {
            val profile = profiles[key] ?: continue
            updated[key] = profile.classify { features ->
                val runtime = detector ?: LiteRtDetector(assets).also { detector = it }
                runtime.predict(features)
            }
        }
        return if (detector == null) profiles to ModelState.WAITING else updated to ModelState.READY
    } catch (_: LinkageError) {
        return profiles to ModelState.FALLBACK
    } catch (_: Exception) {
        return profiles to ModelState.FALLBACK
    } finally {
        try {
            detector?.close()
        } catch (_: RuntimeException) {
            // Native cleanup must not cancel the VPN analysis worker.
        }
    }
}
