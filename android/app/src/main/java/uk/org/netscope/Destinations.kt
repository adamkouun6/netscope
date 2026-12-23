package uk.org.netscope

import java.io.DataInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.RandomAccessFile
import java.net.InetAddress
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.Locale
import java.util.zip.GZIPInputStream
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class CountryIndex private constructor(private val table: ByteBuffer, private val tableSize: Int) {
    companion object {
        private const val WIDTH = 18
        fun load(stream: InputStream): CountryIndex = DataInputStream(GZIPInputStream(stream)).use {
            val size = it.readInt()
            require(size in WIDTH..(64 * 1024 * 1024) && size % WIDTH == 0)
            val data = ByteArray(size)
            it.readFully(data)
            require(it.read() == -1)
            CountryIndex(ByteBuffer.wrap(data).asReadOnlyBuffer(), size)
        }

        /**
         * Extracts the gzipped countries asset once into noBackupFilesDir and memory-maps it read-only,
         * avoiding a permanent ~17.8 MiB ByteArray on the JVM heap. Falls back to [load] on any I/O error.
         */
        fun openMapped(context: android.content.Context): CountryIndex {
            val app = context.applicationContext
            return runCatching {
                val dir = app.noBackupFilesDir
                val target = File(dir, "countries-${BuildConfig.VERSION_CODE}.raw")
                if (!target.isFile || target.length() < WIDTH || target.length() % WIDTH != 0L) {
                    val tmp = File(dir, "countries-${BuildConfig.VERSION_CODE}.tmp")
                    DataInputStream(GZIPInputStream(app.assets.open("countries.bin"))).use { input ->
                        val size = input.readInt()
                        require(size in WIDTH..(64 * 1024 * 1024) && size % WIDTH == 0)
                        FileOutputStream(tmp).use { out ->
                            val buf = ByteArray(64 * 1024)
                            var written = 0
                            while (written < size) {
                                val r = input.read(buf, 0, minOf(buf.size, size - written))
                                require(r > 0) { "truncated countries.bin" }
                                out.write(buf, 0, r)
                                written += r
                            }
                            require(input.read() == -1) { "trailing data in countries.bin" }
                        }
                    }
                    dir.listFiles()?.forEach { f ->
                        if (f.name.startsWith("countries-") && f.name != tmp.name && f.name != target.name) f.delete()
                    }
                    check(tmp.renameTo(target)) { "rename countries raw failed" }
                }
                val size = target.length().toInt()
                require(size in WIDTH..(64 * 1024 * 1024) && size % WIDTH == 0)
                val mapped = RandomAccessFile(target, "r").use { raf ->
                    raf.channel.map(FileChannel.MapMode.READ_ONLY, 0L, size.toLong())
                }
                CountryIndex(mapped, size)
            }.getOrElse {
                app.assets.open("countries.bin").use(::load)
            }
        }
    }

    fun country(ip: InetAddress): String? {
        if (ip.isSiteLocalAddress || ip.isAnyLocalAddress || ip.isLoopbackAddress ||
            ip.isLinkLocalAddress || ip.isMulticastAddress) return null
        val bytes = ip.address
        val pad = 16 - bytes.size
        if (pad == 0 && bytes[0].toInt() and 0xfe == 0xfc) return null
        var low = 0
        var high = tableSize / WIDTH
        while (low < high) {
            val mid = (low + high) ushr 1
            var diff = 0
            val base = mid * WIDTH
            for (i in 0 until 16) {
                val part = if (i < pad) 0 else bytes[i - pad].toInt() and 255
                diff = part - (table.get(base + i).toInt() and 255)
                if (diff != 0) break
            }
            if (diff < 0) high = mid else low = mid + 1
        }
        if (low == 0) return null
        val off = low * WIDTH - 2
        val c0 = (table.get(off).toInt() and 0xFF).toChar()
        val c1 = (table.get(off + 1).toInt() and 0xFF).toChar()
        if ((c0 == '-' && c1 == '-') || (c0 == 'Z' && c1 == 'Z')) return null
        return String(charArrayOf(c0, c1))
    }
}

fun countryName(code: String, isEn: Boolean = false): String =
    Locale.forLanguageTag("und-$code")
        .getDisplayCountry(Locale.forLanguageTag(if (isEn) "en" else "uk"))
        .ifBlank { code }

sealed interface TlsParseResult {
    data class Found(val host: String) : TlsParseResult
    data object NeedMoreData : TlsParseResult
    data object NotApplicable : TlsParseResult
}

// Parse a raw TLS ClientHello handshake body starting at the Handshake header (type=0x01).
// Skips the outer name when ECH (0xfe0d) is advertised.
// When allowPartial is true (for large Post-Quantum ClientHello split across QUIC/TCP packets),
// safely extracts server_name if completely present before the truncated key_share extension.
internal fun parseClientHelloHandshake(
    data: ByteArray,
    offset: Int,
    limit: Int,
    allowPartial: Boolean = false
): TlsParseResult {
    fun u(i: Int) = data[i].toInt() and 255
    fun word(i: Int) = (u(i) shl 8) or u(i + 1)
    if (offset + 4 > limit) return TlsParseResult.NeedMoreData
    if (u(offset) != 1) return TlsParseResult.NotApplicable // HandshakeType.client_hello
    val hsLen = (u(offset + 1) shl 16) or (u(offset + 2) shl 8) or u(offset + 3)
    if (hsLen < 38 || hsLen > 16384) return TlsParseResult.NotApplicable
    val expectedEnd = offset + 4 + hsLen
    if (!allowPartial && expectedEnd > limit) return TlsParseResult.NeedMoreData
    val scanLimit = minOf(expectedEnd, limit)

    var p = offset + 4 + 2 + 32 // version(2) + random(32)
    if (p >= scanLimit) return if (allowPartial) TlsParseResult.NeedMoreData else TlsParseResult.NotApplicable
    p += 1 + u(p) // session_id
    if (p + 2 > scanLimit) return if (allowPartial) TlsParseResult.NeedMoreData else TlsParseResult.NotApplicable
    p += 2 + word(p) // cipher_suites
    if (p >= scanLimit) return if (allowPartial) TlsParseResult.NeedMoreData else TlsParseResult.NotApplicable
    p += 1 + u(p) // compression_methods
    if (p + 2 > scanLimit) return if (allowPartial) TlsParseResult.NeedMoreData else TlsParseResult.NotApplicable
    val extTotalLen = word(p)
    if (!allowPartial && p + 2 + extTotalLen != expectedEnd) return TlsParseResult.NotApplicable
    p += 2

    var name: String? = null
    while (p < scanLimit) {
        if (p + 4 > scanLimit) {
            return if (allowPartial && name != null) TlsParseResult.Found(name)
            else if (allowPartial) TlsParseResult.NeedMoreData
            else TlsParseResult.NotApplicable
        }
        val kind = word(p)
        val size = word(p + 2)
        p += 4
        if (kind == 0xfe0d) return TlsParseResult.NotApplicable // ECH present: never use outer name
        if (p + size > scanLimit) {
            return if (allowPartial && name != null) TlsParseResult.Found(name)
            else if (allowPartial) TlsParseResult.NeedMoreData
            else TlsParseResult.NotApplicable
        }
        if (kind == 0) {
            if (name != null || size !in 6..258 || word(p) != size - 2 ||
                u(p + 2) != 0 || word(p + 3) != size - 5) return TlsParseResult.NotApplicable
            val host = String(data, p + 5, size - 5, Charsets.US_ASCII).lowercase(Locale.ROOT)
            if (!host.contains('.') || host.all { it in '0'..'9' || it == '.' } ||
                host.split('.').any { label ->
                    label.length !in 1..63 || label.first() == '-' || label.last() == '-' ||
                        label.any { it !in 'a'..'z' && it !in '0'..'9' && it != '-' }
                }) return TlsParseResult.NotApplicable
            name = host
        }
        p += size
    }
    return if (name != null) TlsParseResult.Found(name)
    else if (allowPartial && expectedEnd > limit) TlsParseResult.NeedMoreData
    else TlsParseResult.NotApplicable
}

// Parse one or more consecutive TLS Handshake Records (0x16 0x03 ...) containing a ClientHello.
internal fun parseTlsRecord(data: ByteArray, recordOffset: Int, limit: Int, allowPartial: Boolean = false): TlsParseResult {
    fun u(i: Int) = data[i].toInt() and 255
    fun word(i: Int) = (u(i) shl 8) or u(i + 1)
    if (recordOffset + 5 > limit) return TlsParseResult.NeedMoreData
    if (u(recordOffset) != 22 || u(recordOffset + 1) != 3) return TlsParseResult.NotApplicable
    val recordLen = word(recordOffset + 3)
    if (recordLen < 4 || recordLen > 16384) return TlsParseResult.NotApplicable
    val recordEnd = recordOffset + 5 + recordLen

    // Fast path: single TLS record holds entire ClientHello
    if (recordEnd <= limit) {
        val single = parseClientHelloHandshake(data, recordOffset + 5, recordEnd, allowPartial = false)
        if (single !is TlsParseResult.NeedMoreData) return single
    }

    // Multi-record TLS fragmentation (common in Post-Quantum TLS 1.3 ClientHello):
    // strip 5-byte record headers and concatenate handshake payload bytes.
    val handshake = ByteArray((limit - recordOffset).coerceAtMost(8192))
    var pos = recordOffset
    var outLen = 0
    while (pos + 5 <= limit && u(pos) == 22 && u(pos + 1) == 3) {
        val rLen = word(pos + 3)
        if (rLen !in 1..16384) break
        val payloadStart = pos + 5
        val available = (limit - payloadStart).coerceAtMost(rLen)
        val toCopy = available.coerceAtMost(handshake.size - outLen)
        if (toCopy > 0) {
            System.arraycopy(data, payloadStart, handshake, outLen, toCopy)
            outLen += toCopy
        }
        if (payloadStart + rLen > limit) break
        pos = payloadStart + rLen
    }
    if (outLen == 0) return TlsParseResult.NeedMoreData
    val exact = parseClientHelloHandshake(handshake, 0, outLen, allowPartial = false)
    if (exact is TlsParseResult.Found || exact is TlsParseResult.NotApplicable) return exact
    return if (allowPartial) parseClientHelloHandshake(handshake, 0, outLen, allowPartial = true)
    else TlsParseResult.NeedMoreData
}

// Inspect only a complete, unencrypted TLS ClientHello in a single TCP segment.
// Skip the outer name when ECH is advertised. No packet contents are retained.
fun visibleServerName(data: ByteArray, length: Int): String? {
    if (length !in 40..data.size) return null
    fun u(i: Int) = data[i].toInt() and 255
    val tcp = if (u(0) shr 4 == 6) 40 else (u(0) and 15) * 4
    if (tcp < 20 || tcp + 20 > length) return null
    val header = (u(tcp + 12) shr 4) * 4
    val record = tcp + header
    if (header < 20 || record + 44 > length) return null
    return (parseTlsRecord(data, record, length, allowPartial = false) as? TlsParseResult.Found)?.host
}

// Reassembles the first up to 4 KB of a TCP stream to handle multi-segment & multi-record
// Post-Quantum TLS 1.3 ClientHello (e.g., X25519MLKEM768). Discards buffers immediately once resolved.
class TlsClientHelloReassembler(private val maxFlows: Int = 256, private val maxBytes: Int = 4096) {
    private class State(var buf: ByteArray? = null, var len: Int = 0, var done: Boolean = false)
    private val states = LinkedHashMap<Endpoint, State>(64, 0.75f, true)

    fun inspect(ep: Endpoint, packet: ByteArray, length: Int): String? {
        if (ep.protocol != 6 || length !in 40..packet.size) return null
        val ipLen = if ((packet[0].toInt() and 0xF0) == 0x60) 40 else (packet[0].toInt() and 15) * 4
        if (ipLen < 20 || ipLen + 20 > length) return null
        val tcpFlags = packet[ipLen + 13].toInt() and 0xFF
        if ((tcpFlags and 0x02) != 0) {
            states.remove(ep)
            return null
        }
        val tcpHeaderLen = ((packet[ipLen + 12].toInt() and 0xF0) shr 4) * 4
        val payloadOffset = ipLen + tcpHeaderLen
        val payloadLen = length - payloadOffset
        if (tcpHeaderLen < 20 || payloadLen <= 0) return null

        val state = states.getOrPut(ep) {
            if (states.size >= maxFlows) states.remove(states.keys.first())
            State()
        }
        if (state.done) return null

        if (state.buf == null) {
            when (val res = parseTlsRecord(packet, payloadOffset, length, allowPartial = false)) {
                is TlsParseResult.Found -> {
                    state.done = true
                    return res.host
                }
                is TlsParseResult.NotApplicable -> {
                    state.done = true
                    return null
                }
                is TlsParseResult.NeedMoreData -> {
                    if ((packet[payloadOffset].toInt() and 0xFF) != 22) {
                        state.done = true
                        return null
                    }
                    val copyLen = payloadLen.coerceAtMost(maxBytes)
                    val arr = ByteArray(maxBytes)
                    System.arraycopy(packet, payloadOffset, arr, 0, copyLen)
                    state.buf = arr
                    state.len = copyLen
                    // If PQ ClientHello already has full SNI in segment 1, wait for segment 2 for ECH check,
                    // unless segment 1 alone fills buffer.
                    return null
                }
            }
        }

        val arr = state.buf ?: run { state.done = true; return null }
        val toCopy = payloadLen.coerceAtMost(maxBytes - state.len)
        if (toCopy > 0) {
            System.arraycopy(packet, payloadOffset, arr, state.len, toCopy)
            state.len += toCopy
        }
        val atCap = state.len >= maxBytes
        when (val res = parseTlsRecord(arr, 0, state.len, allowPartial = atCap)) {
            is TlsParseResult.Found -> {
                state.buf = null
                state.done = true
                return res.host
            }
            is TlsParseResult.NotApplicable -> {
                state.buf = null
                state.done = true
                return null
            }
            is TlsParseResult.NeedMoreData -> {
                if (atCap) {
                    state.buf = null
                    state.done = true
                }
                return null
            }
        }
    }

    fun clear() = states.clear()
}

// Multi-packet QUIC v1 / v2 Initial CRYPTO frame reassembler (RFC 9000 / 9001 / 9369).
// Handles Post-Quantum QUIC ClientHello split across 2-3 Initial UDP datagrams (YouTube Cronet, Instagram mvfst).
class QuicInitialReassembler(private val maxFlows: Int = 256, private val maxBytes: Int = 4096) {
    private class State(val buf: ByteArray = ByteArray(4096), var maxEnd: Int = 0, var hasZero: Boolean = false, var done: Boolean = false)
    private val states = LinkedHashMap<Endpoint, State>(64, 0.75f, true)

    fun inspect(ep: Endpoint, ipPacket: ByteArray, length: Int): String? {
        if (ep.protocol != 17 || length !in 48..ipPacket.size) return null
        val existing = states[ep]
        if (existing?.done == true) return null
        val version = (ipPacket[0].toInt() and 0xF0) shr 4
        val ipLen = when (version) {
            4 -> (ipPacket[0].toInt() and 0x0F) * 4
            6 -> 40
            else -> return null
        }
        if (ipLen < 20 || ipLen + 8 >= length) return null
        val chunks = extractQuicCryptoFrames(ipPacket, ipLen + 8, length) ?: return null
        if (chunks.isEmpty()) return null

        val state = existing ?: run {
            if (states.size >= maxFlows) states.remove(states.keys.first())
            State().also { states[ep] = it }
        }
        for ((cryptoOff, bytes) in chunks) {
            if (cryptoOff < 0 || cryptoOff >= maxBytes) continue
            val copyLen = bytes.size.coerceAtMost(maxBytes - cryptoOff)
            if (copyLen > 0) {
                System.arraycopy(bytes, 0, state.buf, cryptoOff, copyLen)
                if (cryptoOff == 0) state.hasZero = true
                state.maxEnd = maxOf(state.maxEnd, cryptoOff + copyLen)
            }
        }
        if (!state.hasZero || state.maxEnd < 44) return null

        // Try exact parse first, then allowPartial (safe for PQ QUIC where SNI is at start of ClientHello)
        when (val exact = parseClientHelloHandshake(state.buf, 0, state.maxEnd, allowPartial = false)) {
            is TlsParseResult.Found -> {
                state.done = true
                return exact.host
            }
            is TlsParseResult.NotApplicable -> {
                state.done = true
                return null
            }
            is TlsParseResult.NeedMoreData -> {
                val partial = parseClientHelloHandshake(state.buf, 0, state.maxEnd, allowPartial = true)
                if (partial is TlsParseResult.Found) {
                    state.done = true
                    return partial.host
                }
                if (partial is TlsParseResult.NotApplicable || state.maxEnd >= maxBytes) {
                    state.done = true
                }
                return null
            }
        }
    }

    fun clear() = states.clear()
}

// Single-packet helper (used by unit tests & quick checks)
fun quicServerName(ipPacket: ByteArray, length: Int): String? = runCatching {
    if (length !in 48..ipPacket.size) return null
    val version = (ipPacket[0].toInt() and 0xF0) shr 4
    val ipLen = when (version) {
        4 -> (ipPacket[0].toInt() and 0x0F) * 4
        6 -> 40
        else -> return null
    }
    if (ipLen < 20 || ipLen + 8 >= length) return null
    val chunks = extractQuicCryptoFrames(ipPacket, ipLen + 8, length) ?: return null
    val zero = chunks.firstOrNull { it.first == 0 }?.second ?: return null
    (parseClientHelloHandshake(zero, 0, zero.size, allowPartial = true) as? TlsParseResult.Found)?.host
}.getOrNull()

internal fun extractQuicCryptoFrames(buf: ByteArray, start: Int, limit: Int): List<Pair<Int, ByteArray>>? = runCatching {
    fun u8(i: Int) = buf[i].toInt() and 0xFF
    if (limit - start < 24) return null
    val first = u8(start)
    if ((first and 0xC0) != 0xC0) return null // Long Header + Fixed Bit
    val quicVersion = ((u8(start + 1) shl 24) or (u8(start + 2) shl 16) or
        (u8(start + 3) shl 8) or u8(start + 4))
    val isV1 = quicVersion == 0x00000001
    val isV2 = quicVersion == 0x6B3343CF
    if (!isV1 && !isV2) return null

    val pktType = (first and 0x30) shr 4
    if ((isV1 && pktType != 0) || (isV2 && pktType != 1)) return null // Initial packet only

    var pos = start + 5
    if (pos >= limit) return null
    val dcidLen = u8(pos++)
    if (dcidLen > 20 || pos + dcidLen >= limit) return null
    val dcid = buf.copyOfRange(pos, pos + dcidLen)
    pos += dcidLen

    val scidLen = u8(pos++)
    if (scidLen > 20 || pos + scidLen >= limit) return null
    pos += scidLen

    val (tokenLen, afterTokenLen) = readQuicVarInt(buf, pos, limit) ?: return null
    pos = afterTokenLen + tokenLen.toInt()
    if (pos >= limit) return null

    val (pktLen, pnOffset) = readQuicVarInt(buf, pos, limit) ?: return null
    val pktEnd = (pnOffset + pktLen.toInt()).coerceAtMost(limit)
    if (pnOffset + 20 > pktEnd) return null

    val salt = if (isV1) QUIC_V1_SALT else QUIC_V2_SALT
    val initialSecret = hkdfExtract(salt, dcid)
    val clientSecret = hkdfExpandLabel(initialSecret, "client in", 32)
    val key = hkdfExpandLabel(clientSecret, if (isV1) "quic key" else "quicv2 key", 16)
    val iv = hkdfExpandLabel(clientSecret, if (isV1) "quic iv" else "quicv2 iv", 12)
    val hpKey = hkdfExpandLabel(clientSecret, if (isV1) "quic hp" else "quicv2 hp", 16)

    val sampleOffset = pnOffset + 4
    if (sampleOffset + 16 > pktEnd) return null
    val sample = buf.copyOfRange(sampleOffset, sampleOffset + 16)
    // RFC 9001 §5.4.3 specifies a single AES block for the QUIC header mask.
    val hpCipher = quicHpCipher.get()!!
    hpCipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(hpKey, "AES"))
    val mask = hpCipher.doFinal(sample)

    val unmaskedFirst = (first xor (mask[0].toInt() and 0x0F)) and 0xFF
    val pnLen = (unmaskedFirst and 0x03) + 1
    if (pnOffset + pnLen + 16 > pktEnd) return null

    val aadLen = (pnOffset - start) + pnLen
    val aad = buf.copyOfRange(start, start + aadLen)
    aad[0] = unmaskedFirst.toByte()
    var pn = 0L
    for (i in 0 until pnLen) {
        val b = (u8(pnOffset + i) xor (mask[1 + i].toInt() and 0xFF)) and 0xFF
        aad[pnOffset - start + i] = b.toByte()
        pn = (pn shl 8) or b.toLong()
    }

    val nonce = iv.copyOf()
    for (i in 0 until 8) {
        nonce[11 - i] = (nonce[11 - i].toInt() xor ((pn shr (8 * i)).toInt() and 0xFF)).toByte()
    }

    val ciphertext = buf.copyOfRange(pnOffset + pnLen, pktEnd)
    val gcm = quicGcmCipher.get()!!
    gcm.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
    gcm.updateAAD(aad)
    val plaintext = gcm.doFinal(ciphertext)

    val out = mutableListOf<Pair<Int, ByteArray>>()
    var fPos = 0
    while (fPos < plaintext.size) {
        val frameType = plaintext[fPos].toInt() and 0xFF
        when (frameType) {
            0x00, 0x01 -> fPos++ // PADDING, PING
            0x02, 0x03 -> {
                // ACK frame: skip largestAck, ackDelay, rangeCount, firstRange + ranges (+ ECN counts for 0x03)
                fPos++
                val (_, p1) = readQuicVarInt(plaintext, fPos, plaintext.size) ?: break
                val (_, p2) = readQuicVarInt(plaintext, p1, plaintext.size) ?: break
                val (rangeCount, p3) = readQuicVarInt(plaintext, p2, plaintext.size) ?: break
                var cur = readQuicVarInt(plaintext, p3, plaintext.size)?.second ?: break
                repeat(rangeCount.toInt().coerceAtMost(32)) {
                    cur = readQuicVarInt(plaintext, cur, plaintext.size)?.second ?: return out
                    cur = readQuicVarInt(plaintext, cur, plaintext.size)?.second ?: return out
                }
                if (frameType == 0x03) {
                    repeat(3) { cur = readQuicVarInt(plaintext, cur, plaintext.size)?.second ?: return out }
                }
                fPos = cur
            }
            0x06 -> {
                fPos++
                val (cryptoOffset, afterOff) = readQuicVarInt(plaintext, fPos, plaintext.size) ?: break
                val (cryptoLen, dataStart) = readQuicVarInt(plaintext, afterOff, plaintext.size) ?: break
                val dataEnd = dataStart + cryptoLen.toInt()
                if (dataEnd > plaintext.size) break
                out.add(cryptoOffset.toInt() to plaintext.copyOfRange(dataStart, dataEnd))
                fPos = dataEnd
            }
            else -> break
        }
    }
    out
}.getOrNull()

private val QUIC_V1_SALT = byteArrayOf(
    0x38, 0x76, 0x2c, 0xf7.toByte(), 0xf5.toByte(), 0x59, 0x34, 0xb3.toByte(),
    0x4d, 0x17, 0x9a.toByte(), 0xe6.toByte(), 0xa4.toByte(), 0xc8.toByte(), 0x0c, 0xad.toByte(),
    0xcc.toByte(), 0xbb.toByte(), 0x7f, 0x0a
)

private val QUIC_V2_SALT = byteArrayOf(
    0x0d, 0xed.toByte(), 0xe3.toByte(), 0xde.toByte(), 0xf7.toByte(), 0x00, 0xa6.toByte(), 0xdb.toByte(),
    0x81.toByte(), 0x93.toByte(), 0x81.toByte(), 0xbe.toByte(), 0x6e, 0x26, 0x9d.toByte(), 0xcb.toByte(),
    0xf9.toByte(), 0xbd.toByte(), 0x2e, 0xd9.toByte()
)

private fun readQuicVarInt(buf: ByteArray, pos: Int, limit: Int): Pair<Long, Int>? {
    if (pos >= limit) return null
    val first = buf[pos].toInt() and 0xFF
    val len = 1 shl (first shr 6)
    if (pos + len > limit) return null
    var v = (first and 0x3F).toLong()
    for (i in 1 until len) v = (v shl 8) or (buf[pos + i].toInt() and 0xFF).toLong()
    return v to (pos + len)
}

// Thread-local JCA primitives eliminate 7 provider lookups per QUIC Initial packet on the consumer thread.
@Suppress("GetInstance")
private val quicHpCipher = ThreadLocal.withInitial { Cipher.getInstance("AES/ECB/NoPadding") }
private val quicGcmCipher = ThreadLocal.withInitial { Cipher.getInstance("AES/GCM/NoPadding") }
private val quicHmac = ThreadLocal.withInitial { Mac.getInstance("HmacSHA256") }

private fun hkdfExtract(salt: ByteArray, ikm: ByteArray): ByteArray {
    val mac = quicHmac.get()!!
    mac.init(SecretKeySpec(salt, "HmacSHA256"))
    return mac.doFinal(ikm)
}

private fun hkdfExpandLabel(secret: ByteArray, label: String, length: Int): ByteArray {
    val fullLabel = ("tls13 $label").toByteArray(Charsets.US_ASCII)
    val info = ByteArray(2 + 1 + fullLabel.size + 1 + 1)
    info[0] = (length shr 8).toByte()
    info[1] = (length and 0xFF).toByte()
    info[2] = fullLabel.size.toByte()
    System.arraycopy(fullLabel, 0, info, 3, fullLabel.size)
    info[3 + fullLabel.size] = 0
    info[4 + fullLabel.size] = 1
    val mac = quicHmac.get()!!
    mac.init(SecretKeySpec(secret, "HmacSHA256"))
    return mac.doFinal(info).copyOf(length)
}

data class Destination(val key: String, val count: Int, val total: Long)
fun topDestinations(events: List<Connection>, byBytes: Boolean, key: (Connection) -> String?): List<Destination> =
    events.filter { it.allowed }.groupBy(key).mapNotNull { (id, rows) ->
        id?.let { Destination(it, rows.size, rows.sumOf { row -> row.usage.total }) }
    }.sortedWith(compareByDescending<Destination> { if (byBytes) it.total else it.count.toLong() }
        .thenBy { it.key }).take(5)

const val INTERVAL = 300_000L
class ActivityWindow {
    private val tags = LongArray(12) { Long.MIN_VALUE }
    private val bytes = LongArray(12)
    private fun index(slot: Long) = Math.floorMod(slot, 12L).toInt()
    fun record(time: Long, size: Int) {
        val slot = time / INTERVAL
        val i = index(slot)
        if (tags[i] != slot) {
            tags[i] = slot
            bytes[i] = 0
        }
        bytes[i] += size.toLong()
    }
    fun values(now: Long) = List(12) {
        val slot = now / INTERVAL - 11 + it
        val i = index(slot)
        if (tags[i] == slot) bytes[i] else 0L
    }
    fun clear() {
        tags.fill(Long.MIN_VALUE)
        bytes.fill(0)
    }
}
