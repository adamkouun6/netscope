package uk.org.netscope

import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.zip.GZIPInputStream

// Pure logic for the server-published blocklists (no Android APIs, unit-tested on the JVM).
// Format and matching rules mirror services/intel/blocklists.mjs on netscope.org.uk:
//  - each entry blocks the name and all its subdomains;
//  - a query is matched by hashing the name and every parent with at least two labels;
//  - hash = first 8 bytes of SHA-256(lowercase ASCII name) as a signed big-endian Long;
//  - category files: gzip("NSBL" | u8 format=1 | 3 zero bytes | u32 BE count | count x i64 BE, sorted signed).

object BlocklistHash {
    private val sha256 = ThreadLocal.withInitial { MessageDigest.getInstance("SHA-256") }

    fun hash64(name: String): Long {
        val md = sha256.get()!!
        md.reset()
        val d = md.digest(name.toByteArray(Charsets.US_ASCII))
        var v = 0L
        for (i in 0 until 8) v = (v shl 8) or (d[i].toLong() and 0xFF)
        return v
    }

    /**
     * The query name and every parent with >= 2 labels. No label validation on purpose:
     * DNS resolves names with "_" or long labels, a strict check would let them bypass the list.
     */
    fun candidates(name: String): List<String> {
        val d = name.lowercase(java.util.Locale.ROOT).trimEnd('.')
        if (d.isEmpty() || d.length > 253 || d.startsWith('.') || ".." in d) return emptyList()
        val out = ArrayList<String>(4)
        out.add(d)
        var i = d.indexOf('.')
        while (i != -1 && d.indexOf('.', i + 1) != -1) {
            out.add(d.substring(i + 1))
            i = d.indexOf('.', i + 1)
        }
        return out
    }
}

class BlocklistSet(private val values: LongArray) {
    val size: Int get() = values.size
    operator fun contains(hash: Long): Boolean = java.util.Arrays.binarySearch(values, hash) >= 0

    companion object {
        /** Decodes an already gunzipped NSBL buffer; throws on any structural problem. */
        fun decode(raw: ByteArray): BlocklistSet {
            require(raw.size >= 12 && raw[0] == 'N'.code.toByte() && raw[1] == 'S'.code.toByte() &&
                raw[2] == 'B'.code.toByte() && raw[3] == 'L'.code.toByte()) { "bad header" }
            require(raw[4].toInt() == 1) { "unsupported format" }
            val n = ((raw[8].toLong() and 0xFF) shl 24) or ((raw[9].toLong() and 0xFF) shl 16) or
                ((raw[10].toLong() and 0xFF) shl 8) or (raw[11].toLong() and 0xFF)
            require(n <= 4_000_000 && raw.size.toLong() == 12 + n * 8) { "bad length" }
            val values = LongArray(n.toInt())
            var o = 12
            for (i in values.indices) {
                var v = 0L
                for (k in 0 until 8) v = (v shl 8) or (raw[o + k].toLong() and 0xFF)
                values[i] = v
                o += 8
            }
            for (i in 1 until values.size) require(values[i - 1] < values[i]) { "not sorted" }
            return BlocklistSet(values)
        }

        fun gunzip(bytes: ByteArray, limit: Int = 64 shl 20): ByteArray {
            GZIPInputStream(ByteArrayInputStream(bytes)).use { input ->
                val out = ByteArrayOutputStream(bytes.size * 3)
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val r = input.read(buf)
                    if (r < 0) break
                    out.write(buf, 0, r)
                    require(out.size() <= limit) { "file too large" }
                }
                return out.toByteArray()
            }
        }
    }
}

/**
 * Decides whether a DNS name is blocked. [sets] are checked in order and the first matching
 * category id is returned. [allow] are user exceptions: the name itself and its subdomains are never blocked.
 */
class BlocklistMatcher(private val sets: List<Pair<String, BlocklistSet>>, allow: Set<String> = emptySet()) {
    private val allowHashes: Set<Long> = allow.mapNotNull { a -> BlocklistHash.candidates(a).firstOrNull() }
        .map(BlocklistHash::hash64).toHashSet()
    val isEmpty: Boolean get() = sets.isEmpty()
    val total: Int get() = sets.sumOf { it.second.size }

    fun match(name: String): String? {
        if (sets.isEmpty()) return null
        val hashes = BlocklistHash.candidates(name).map(BlocklistHash::hash64)
        if (hashes.isEmpty() || hashes.any { it in allowHashes }) return null
        for ((id, set) in sets) if (hashes.any { it in set }) return id
        return null
    }

    companion object { val EMPTY = BlocklistMatcher(emptyList()) }
}

data class BlocklistCategory(
    val id: String,
    val group: String,
    val default: Boolean,
    val nameUk: String,
    val nameEn: String,
    val count: Int,
    val file: String,
    val bytes: Long,
    val sha256: String,
    val sourceVersion: String?
)

data class BlocklistManifest(
    val format: Int,
    val keyId: String,
    val version: String,
    val generatedAt: String,
    val categories: List<BlocklistCategory>
) {
    fun category(id: String) = categories.firstOrNull { it.id == id }
}

object BlocklistManifests {
    /** Public key of the netscope.org.uk blocklist signer (keyId 65bf6fb9ebaf54dc). The ONLY key trusted. */
    const val TRUSTED_KEY_ID = "65bf6fb9ebaf54dc"
    const val TRUSTED_SPKI_BASE64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAECfW9SKrvGO6+YrpZKeUoSOeCIdRMoVJLYLmEA1JyY7XdWC4ZIbmUC3hh8bj8xeOCxF5rgWtNvi5Q5OgG9oEnfA=="

    private val SAFE_FILE = Regex("^[a-z0-9][a-z0-9.-]{0,80}\\.bin\\.gz$")
    private val SHA = Regex("^[0-9a-f]{64}$")

    class Rejected(message: String) : Exception(message)

    /**
     * Verifies manifest.bundle.json with [spkiBase64] and parses it. Never trusts the bundle's own keyId
     * or any key published on the server. Throws [Rejected] for anything that is not a valid, signed manifest.
     */
    fun verifyBundle(bundleJson: String, spkiBase64: String = TRUSTED_SPKI_BASE64): Pair<BlocklistManifest, ByteArray> {
        val bundle = runCatching { JSONObject(bundleJson) }.getOrElse { throw Rejected("bundle is not JSON") }
        val body = runCatching { Base64.getDecoder().decode(bundle.getString("manifest")) }.getOrElse { throw Rejected("bad manifest field") }
        val sig = runCatching { Base64.getDecoder().decode(bundle.getString("signature")) }.getOrElse { throw Rejected("bad signature field") }
        val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(spkiBase64)))
        val ok = runCatching {
            Signature.getInstance("SHA256withECDSA").run { initVerify(key); update(body); verify(sig) }
        }.getOrDefault(false)
        if (!ok) throw Rejected("signature invalid")
        val parsed = parse(String(body, Charsets.UTF_8))
        if (spkiBase64 == TRUSTED_SPKI_BASE64 && parsed.keyId != TRUSTED_KEY_ID) {
            throw Rejected("unexpected keyId ${parsed.keyId}")
        }
        return parsed to body
    }

    fun parse(json: String): BlocklistManifest {
        val m = runCatching { JSONObject(json) }.getOrElse { throw Rejected("manifest is not JSON") }
        val format = m.optInt("format", -1)
        if (format != 1) throw Rejected("unsupported format $format")
        val version = m.optString("version")
        if (!Regex("^\\d{12}$").matches(version)) throw Rejected("bad version")
        val arr = m.optJSONArray("categories") ?: throw Rejected("no categories")
        val cats = ArrayList<BlocklistCategory>()
        for (i in 0 until arr.length()) {
            val c = arr.optJSONObject(i) ?: continue
            val file = c.optString("file")
            val sha = c.optString("sha256")
            val id = c.optString("id")
            if (!Regex("^[a-z0-9-]{1,40}$").matches(id) || !SAFE_FILE.matches(file) || !SHA.matches(sha)) continue
            val name = c.optJSONObject("name")
            val src = c.optJSONObject("source")
            cats += BlocklistCategory(
                id = id,
                group = c.optString("group"),
                default = c.optBoolean("default", false),
                nameUk = name?.optString("uk")?.take(80).orEmpty().ifEmpty { id },
                nameEn = name?.optString("en")?.take(80).orEmpty().ifEmpty { id },
                count = c.optInt("count", 0),
                file = file,
                bytes = c.optLong("bytes", 0),
                sha256 = sha,
                sourceVersion = src?.optString("version")?.takeIf { it.isNotEmpty() && it != "null" }?.take(40)
            )
        }
        if (cats.isEmpty()) throw Rejected("no valid categories")
        return BlocklistManifest(format, m.optString("keyId"), version, m.optString("generatedAt"), cats)
    }

    /** Anti-rollback: accept only the same or a newer version than the one already installed. */
    fun acceptable(candidate: String, installed: String?): Boolean = installed == null || candidate >= installed

    fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}

/** Which categories the user wants. Ads levels are mutually exclusive. */
data class BlocklistChoice(
    val adsLevel: String = "ads-multi", // "", "ads-light", "ads-multi", "ads-pro"
    val threats: Boolean = true,
    val vendors: Set<String> = emptySet(), // e.g. "native-samsung"
    val allowDomains: Set<String> = emptySet(),
    val bypassApps: Set<String> = emptySet()
) {
    fun categoryIds(): List<String> = buildList {
        if (threats) add("threats") // threats first: the journal shows the most serious reason
        if (adsLevel.isNotEmpty()) add(adsLevel)
        addAll(vendors.sorted())
    }

    companion object {
        val ADS_LEVELS = listOf("", "ads-light", "ads-multi", "ads-pro")
        val VENDORS = listOf("native-samsung", "native-xiaomi", "native-huawei", "native-oppo-realme", "native-vivo",
            "native-tiktok", "native-apple", "native-windows", "native-lgwebos")
    }
}
