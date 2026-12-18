package uk.org.netscope

internal object NativeStack {
    val available by lazy { runCatching { System.loadLibrary("netscope") }.isSuccess }
    external fun begin(mtu: Int): Long
    external fun end(id: Long)
    external fun push(id: Long, packet: ByteArray, length: Int)
    external fun pull(id: Long, packet: java.nio.ByteBuffer): Int
    external fun counters(id: Long): LongArray
}

data class Connection(
    val time: Long,
    val pkg: String,
    val address: String,
    val link: Link,
    val port: Int,
    val protocol: Int,
    val allowed: Boolean,
    val usage: Usage = Usage(),
    val packets: Long = 0,
    val domain: String? = null,
    val country: String? = null,
    val domainSource: String? = null,
    val flowId: Long = 0L
)

data class FlowDelta(
    val time: Long,
    val pkg: String,
    val installTime: Long,
    val link: Link,
    val address: String,
    val port: Int,
    val protocol: Int,
    val allowed: Boolean,
    val country: String?,
    val domain: String?,
    val domainSource: String?,
    val rxDelta: Long,
    val txDelta: Long,
    val packetsDelta: Long,
    val isNewFlow: Boolean,
    val flowId: Long,
    val epoch: Long = 0L
)

// Active flow tracking is separated from the 100-row visible UI journal so long-lived flows
// evicted from the UI list continue accounting download/upload bytes accurately. Never store payloads.
class ConnectionLog {
    internal class Entry(val base: Connection, val epoch: Long, val install: Long) {
        var time = base.time
        var packets = 0L
        var rx = 0L
        var tx = 0L
        @Volatile var domain = base.domain
        var source = base.domainSource
        @Volatile var country = base.country
        @Volatile var metadataDone = false
        var metadataStarted = false
        var inspections = 0
        var batch: Batch? = null
        var batchGeneration = -1L
        var pending = false
        val id get() = base.flowId
        fun snapshot() = base.copy(time = time, packets = packets, usage = Usage(rx, tx),
            country = country, domain = domain, domainSource = source)
    }

    internal class Batch(val entry: Entry, var time: Long, val fresh: Boolean) {
        var rx = 0L
        var tx = 0L
        var packets = 0L
        fun freeze(): FlowDelta = with(entry.base) {
            FlowDelta(this@Batch.time, pkg, entry.install, link, address, port, protocol, allowed,
                entry.country, entry.domain, entry.source, rx, tx, this@Batch.packets, fresh, flowId, entry.epoch)
        }
    }

    private val active = LinkedHashMap<Endpoint, Entry>(512, .75f, true)
    private val visible = LinkedHashMap<Entry, Entry>(128, .75f, true)
    private val activity = Link.entries.associateWith { ActivityWindow() }
    private var nextId = java.security.SecureRandom().nextLong()
    private var batches = ArrayList<Batch>()
    private var batchGeneration = 0L
    internal val dirty = kotlinx.coroutines.flow.MutableStateFlow(0L)
    private fun changed() {
        version++
        if (dirty.value == 0L) dirty.value = version
    }
    private val batchLoss = java.util.concurrent.atomic.AtomicLong()
    val lostDeltas get() = batchLoss.get()
    @Volatile var countries: CountryIndex? = null
    @Volatile var onDelta: ((FlowDelta) -> Unit)? = null
    @Volatile internal var disk: HistoryStore? = null
    @Volatile internal var behavior = false
    @Volatile internal var interactive = true
    @Volatile var version: Long = 0L
        private set

    companion object {
        private const val MAX_VISIBLE = 100
        private const val MAX_ACTIVE = 1024
        private const val MAX_PENDING = 8192
        private const val IDLE_TIMEOUT_MS = 90_000L
        private const val SYN_RETRANSMIT_WINDOW_MS = 5_000L
    }

    // Only primitive additions in the common path. The SQLite worker drains complete batches.
    private fun add(e: Entry, now: Long, rx: Long, tx: Long, fresh: Boolean, packets: Long = 1): Batch? {
        val immediate = onDelta != null
        if (!immediate && disk?.isDiskEnabled() != true) return null
        var b = e.batch
        if (immediate || e.batchGeneration != batchGeneration || b == null || HistoryEngine.hourUtc(b.time) != HistoryEngine.hourUtc(now)) {
            if (!immediate && batches.size >= MAX_PENDING) {
                batchLoss.incrementAndGet()
                return null
            }
            b = Batch(e, now, fresh)
            if (!immediate) {
                e.batch = b
                e.batchGeneration = batchGeneration
                batches.add(b)
                if (batches.size == 1) e.pending = true
            }
        }
        b.time = maxOf(now, b.time)
        b.rx += rx
        b.tx += tx
        b.packets += packets
        return if (immediate) b else null
    }

    @Synchronized internal fun drain(): List<Batch> {
        if (batches.isEmpty()) return emptyList()
        val old = batches
        batches = ArrayList()
        batchGeneration++
        return old
    }

    private fun publish(e: Entry, batch: Batch?, schedule: Boolean, fresh: Boolean, rx: Long, tx: Long) {
        if (behavior && e.base.allowed) BehaviorStore.recordBytes(e.epoch, e.base.pkg, e.install,
            e.base.link, tx, rx, fresh, interactive)
        if (schedule) disk?.scheduleWrite()
        if (batch != null) onDelta?.invoke(batch.freeze())
    }

    internal fun sent(ep: Endpoint, pkg: String, link: Link, epoch: Long, allowed: Boolean, bytes: Int,
        now: Long, newTcp: Boolean, domain: String? = null, domainSource: String? = null,
        installTime: Long = 0L): Entry {
        val e: Entry
        val fresh: Boolean
        val batch: Batch?
        val schedule: Boolean
        val tx = if (allowed) bytes.toLong() else 0L
        synchronized(this) {
            val prev = active[ep]
            val keep = prev != null && prev.epoch == epoch && prev.base.pkg == pkg &&
                prev.base.allowed == allowed && prev.base.link == link && prev.install == installTime &&
                now - prev.time <= IDLE_TIMEOUT_MS && (!newTcp ||
                (prev.rx == 0L && prev.packets <= 5L && now - prev.time <= SYN_RETRANSMIT_WINDOW_MS))
            fresh = !keep
            e = if (keep) prev else {
                if (prev != null) visible.remove(prev)
                val row = Connection(now, pkg, ep.remote.address.hostAddress ?: "—", link,
                    ep.remote.port, ep.protocol, allowed, flowId = ++nextId)
                Entry(row, epoch, installTime).also {
                    active[ep] = it
                    if (active.size > MAX_ACTIVE) active.remove(active.keys.first())
                }
            }
            if (allowed) {
                activity.getValue(link).record(now, bytes)
            }
            if (e.domain == null && domain != null) {
                e.domain = domain
                e.source = domainSource
            }
            e.time = maxOf(e.time, now)
            e.tx += tx
            e.packets++
            visible[e] = e
            if (visible.size > MAX_VISIBLE) visible.remove(visible.keys.first())
            changed()
            batch = add(e, now, 0, tx, fresh)
            schedule = e.pending
            e.pending = false
        }
        publish(e, batch, schedule, fresh, 0, tx)
        return e
    }

    fun received(ep: Endpoint, epoch: Long, bytes: Int, now: Long) =
        receivedKey(Endpoint(ep.protocol, ep.remote, ep.local), epoch, bytes, now)

    internal fun receivedKey(key: Endpoint, epoch: Long, bytes: Int, now: Long) {
        val e: Entry
        val batch: Batch?
        val schedule: Boolean
        synchronized(this) {
            e = active[key] ?: return
            if (!e.base.allowed || e.epoch != epoch) return
            activity.getValue(e.base.link).record(now, bytes)
            e.time = maxOf(e.time, now)
            e.rx += bytes.toLong()
            e.packets++
            changed()
            batch = add(e, now, bytes.toLong(), 0, false)
            schedule = e.pending
            e.pending = false
        }
        publish(e, batch, schedule, false, bytes.toLong(), 0)
    }

    internal fun enrich(ep: Endpoint, e: Entry, domain: String?, source: String?, country: String?) {
        val schedule = synchronized(this) {
            if (active[ep] !== e) return
            val hasDomain = domain != null && e.domain == null
            val hasCountry = e.country == null && country != null
            if (!hasDomain && !hasCountry) return
            if (hasDomain) { e.domain = domain; e.source = source }
            if (hasCountry) e.country = country
            changed()
            if (e.batchGeneration != batchGeneration || e.batch == null) add(e, e.time, 0, 0, false, 0)
            e.pending.also { e.pending = false }
        }
        if (schedule) disk?.scheduleWrite()
    }

    fun updateDomain(ep: Endpoint, epoch: Long, domain: String, source: String) {
        val e = synchronized(this) { active[ep]?.takeIf { it.epoch == epoch } } ?: return
        enrich(ep, e, domain, source, null)
    }

    fun attachCountries(table: CountryIndex) {
        countries = table
        val existing = synchronized(this) { active.map { it.key to it.value } }
        for ((key, entry) in existing) enrich(key, entry, null, null, table.country(key.remote.address))
    }

    @Synchronized fun snapshot(): List<Connection> {
        dirty.value = 0L
        return visible.values.map { it.snapshot() }.asReversed()
    }
    @Synchronized fun volumes(now: Long) = activity.mapValues { it.value.values(now) }
    @Synchronized fun clear() {
        batches.clear()
        active.clear()
        visible.clear()
        activity.values.forEach { it.clear() }
        changed()
    }
}

fun isNewTcp(packet: ByteArray, length: Int, ep: Endpoint): Boolean {
    if (ep.protocol != 6) return false
    val start = if (packet[0].toInt() and 0xf0 == 0x60) 40 else (packet[0].toInt() and 15) * 4
    return length > start + 13 && packet[start + 13].toInt() and 0x12 == 2
}
