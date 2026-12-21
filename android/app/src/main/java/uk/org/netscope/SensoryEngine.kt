package uk.org.netscope

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.runtime.staticCompositionLocalOf
import java.time.LocalTime
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

enum class SensoryEvent {
    CLOCK_TICK,
    LOW_TICK,
    SCALE_TICK,
    CONFIRM,
    REJECT,
    HEAVY_CLICK,
    GESTURE_THRESHOLD,
    RATCHET,
    GEIGER,
    POWER_ON,
    POWER_OFF,
    UNDO
}

/**
 * Adaptive haptic + synthesized micro-audio sensory engine.
 * - Zero external audio assets (synthesizes crisp 10-160ms PCM pulses on a single background executor).
 * - Respects user SensoryMode (SILENT / VIBE_ONLY / SUBTLE / PRO), Night Quiet hours (23:00-07:00),
 *   HapticIntensity, and system ringer mode.
 */
class SensoryEngine(context: Context) {
    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(AudioManager::class.java)
    private val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
        appContext.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        appContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }
    private val audioExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "netscope-audio").apply { isDaemon = true }
    }
    private val toneCache = java.util.concurrent.ConcurrentHashMap<Int, ShortArray>()
    private val lastAudioNs = java.util.concurrent.atomic.AtomicLong(0L)

    fun release() {
        audioExecutor.shutdownNow()
    }

    @Volatile var settings: UserSettings = UserSettings()

    fun effectiveMode(): SensoryMode {
        val s = settings
        if (s.nightQuiet) {
            val hour = LocalTime.now().hour
            if (hour !in 7..22) return SensoryMode.SILENT
        }
        return s.sensoryMode
    }

    fun fire(event: SensoryEvent, pitchStep: Int = 0, progress: Float = 0f) {
        val mode = effectiveMode()
        if (mode == SensoryMode.SILENT) return
        vibrate(event, mode)
        if (mode == SensoryMode.SUBTLE || mode == SensoryMode.PRO) {
            val ringer = audioManager?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
            if (ringer == AudioManager.RINGER_MODE_NORMAL) {
                playSynthesizedTone(event, mode == SensoryMode.PRO, pitchStep, progress)
            }
        }
    }

    private fun vibrate(event: SensoryEvent, mode: SensoryMode) {
        val vib = vibrator ?: return
        if (!vib.hasVibrator()) return
        val baseAmp = settings.hapticIntensity.amp
        val amp = if (mode == SensoryMode.PRO) (baseAmp * 1.15f).toInt().coerceAtMost(255) else baseAmp

        runCatching {
            val effect = when (event) {
                SensoryEvent.CLOCK_TICK, SensoryEvent.SCALE_TICK ->
                    VibrationEffect.createOneShot(10, (amp * 0.7f).toInt().coerceAtLeast(30))
                SensoryEvent.LOW_TICK ->
                    VibrationEffect.createOneShot(12, (amp * 0.8f).toInt().coerceAtLeast(35))
                SensoryEvent.RATCHET ->
                    VibrationEffect.createOneShot(8, (amp * 0.75f).toInt().coerceAtLeast(35))
                SensoryEvent.GEIGER ->
                    VibrationEffect.createOneShot(6, (amp * 0.45f).toInt().coerceAtLeast(24))
                SensoryEvent.GESTURE_THRESHOLD ->
                    VibrationEffect.createOneShot(16, amp)
                SensoryEvent.HEAVY_CLICK, SensoryEvent.POWER_OFF ->
                    VibrationEffect.createOneShot(28, (amp * 1.15f).toInt().coerceAtMost(255))
                SensoryEvent.CONFIRM, SensoryEvent.POWER_ON, SensoryEvent.UNDO ->
                    VibrationEffect.createWaveform(longArrayOf(0, 14, 30, 20), intArrayOf(0, amp, 0, (amp * 0.9f).toInt().coerceAtLeast(30)), -1)
                SensoryEvent.REJECT ->
                    VibrationEffect.createWaveform(longArrayOf(0, 22, 26, 22), intArrayOf(0, amp, 0, amp), -1)
            }
            vib.vibrate(effect)
        }
    }

    private fun playSynthesizedTone(event: SensoryEvent, isPro: Boolean, pitchStep: Int, progress: Float) {
        val now = System.nanoTime()
        val prev = lastAudioNs.get()
        if (now - prev < 28_000_000L || !lastAudioNs.compareAndSet(prev, now)) return
        if (audioExecutor.isShutdown) return
        audioExecutor.execute {
            runCatching {
                val sampleRate = 22050
                val vol = if (isPro) 0.22f else 0.11f
                val cacheKey = when (event) {
                    SensoryEvent.RATCHET -> (event.ordinal shl 8) or (if (isPro) 0x80 else 0) or ((progress.coerceIn(0f, 1f) * 16).toInt() and 0x7F)
                    SensoryEvent.SCALE_TICK -> (event.ordinal shl 8) or (if (isPro) 0x80 else 0) or (pitchStep.coerceIn(0, 6) and 0x7F)
                    else -> (event.ordinal shl 8) or (if (isPro) 0x80 else 0)
                }
                val samples: ShortArray = toneCache.getOrPut(cacheKey) {
                    when (event) {
                        SensoryEvent.CLOCK_TICK -> synthChirp(sampleRate, if (isPro) 1320.0 else 880.0, 420.0, 18, vol, isPro)
                        SensoryEvent.LOW_TICK -> synthChirp(sampleRate, 280.0, 140.0, 32, vol * 1.1f, false)
                        SensoryEvent.GESTURE_THRESHOLD -> synthChirp(sampleRate, 340.0, 760.0, 45, vol, true)
                        SensoryEvent.RATCHET -> {
                            val f = 320.0 + progress.coerceIn(0f, 1f) * 560.0
                            synthChirp(sampleRate, f, f * 0.72, 20, vol * 0.9f, true)
                        }
                        SensoryEvent.SCALE_TICK -> {
                            val pentatonic = doubleArrayOf(523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66)
                            val f = pentatonic[pitchStep.coerceIn(0, pentatonic.lastIndex)]
                            synthChirp(sampleRate, f, f * 0.96, 55, vol, isPro)
                        }
                        SensoryEvent.GEIGER -> synthChirp(sampleRate, 1600.0, 900.0, 8, vol * 0.45f, true)
                        SensoryEvent.CONFIRM, SensoryEvent.POWER_ON -> synthDualChime(sampleRate, 523.25, 783.99, 140, vol, isPro)
                        SensoryEvent.UNDO -> synthChirp(sampleRate, 440.0, 760.0, 75, vol * 0.9f, false)
                        SensoryEvent.REJECT, SensoryEvent.HEAVY_CLICK, SensoryEvent.POWER_OFF ->
                            synthChirp(sampleRate, 185.0, 62.0, 110, vol * 1.25f, true)
                    }
                }
                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                val fmt = AudioFormat.Builder()
                    .setSampleRate(sampleRate)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
                val byteLen = samples.size * 2
                val track = AudioTrack.Builder()
                    .setAudioAttributes(attrs)
                    .setAudioFormat(fmt)
                    .setBufferSizeInBytes(byteLen.coerceAtLeast(AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)))
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .build()
                track.write(samples, 0, samples.size)
                track.play()
                Thread.sleep(((samples.size * 1000L) / sampleRate) + 15L)
                track.stop()
                track.release()
            }
        }
    }

    private fun synthChirp(sr: Int, f0: Double, f1: Double, ms: Int, vol: Float, triangle: Boolean): ShortArray {
        val n = (sr * ms) / 1000
        val out = ShortArray(n)
        var phase = 0.0
        for (i in 0 until n) {
            val t = i.toDouble() / n.coerceAtLeast(1)
            val freq = f0 + (f1 - f0) * t
            phase += 2.0 * PI * freq / sr
            val env = exp(-4.8 * t) * (if (i < 16) i / 16.0 else 1.0)
            val wave = if (triangle) (2.0 / PI) * kotlin.math.asin(sin(phase)) else sin(phase)
            out[i] = (wave * env * vol * Short.MAX_VALUE).toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return out
    }

    private fun synthDualChime(sr: Int, f1: Double, f2: Double, ms: Int, vol: Float, triangle: Boolean): ShortArray {
        val n = (sr * ms) / 1000
        val split = (sr * 55) / 1000
        val out = ShortArray(n)
        var p1 = 0.0
        var p2 = 0.0
        for (i in 0 until n) {
            p1 += 2.0 * PI * f1 / sr
            val t1 = i.toDouble() / n
            val w1 = (if (triangle) (2.0 / PI) * kotlin.math.asin(sin(p1)) else sin(p1)) * exp(-5.0 * t1)
            var w2 = 0.0
            if (i >= split) {
                p2 += 2.0 * PI * f2 / sr
                val t2 = (i - split).toDouble() / (n - split).coerceAtLeast(1)
                w2 = (if (triangle) (2.0 / PI) * kotlin.math.asin(sin(p2)) else sin(p2)) * exp(-4.2 * t2)
            }
            val mixed = (w1 + w2) * 0.6 * vol * Short.MAX_VALUE
            out[i] = mixed.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return out
    }
}

val LocalSensory = staticCompositionLocalOf<SensoryEngine?> { null }
