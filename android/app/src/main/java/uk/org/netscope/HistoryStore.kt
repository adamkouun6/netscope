package uk.org.netscope

import androidx.core.content.edit

import androidx.core.database.sqlite.transaction
import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.time.ZoneId
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

enum class HistoryMode { MEMORY_ONLY, LOCAL_DISK }

data class HourlyKey(
    val hourUtc: Long,
    val pkg: String,
    val installTime: Long,
    val link: Link,
    val country: String, // "" for unknown
    val domain: String   // "" for unknown
)

data class HourlyRow(
    val key: HourlyKey,
    val rxBytes: Long,
    val txBytes: Long,
    val flows: Long
) {
    val total: Long get() = rxBytes + txBytes
}

data class HistorySummary(
    val totalRx: Long,
    val totalTx: Long,
    val totalFlows: Long,
    val knownDomainFlows: Long,
    val hourlyBuckets: List<Pair<Long, Long>>, // (hourUtc, totalBytes)
    val topDomains: List<Destination>,
    val topCountries: List<Destination>,
    val byApp: Map<String, Usage>
) {
    val totalBytes: Long get() = totalRx + totalTx
}

data class SessionWindow(val startedAt: Long, val endedAt: Long?)

interface HistoryBackend {
    fun writeBatch(rows: List<HourlyRow>, flows: List<Connection>, installs: Map<Long, Long>, ids: List<Long>) {
        if (rows.isNotEmpty()) upsertHourlyBatch(rows)
        if (flows.isNotEmpty()) upsertFlowBatch(flows, installs, ids)
    }
    fun upsertHourlyBatch(rows: List<HourlyRow>)
    fun upsertFlowBatch(flows: List<Connection>, installTimes: Map<Long, Long>, flowIds: List<Long>)
    fun queryHourly(startHourUtc: Long, endHourUtc: Long, transport: Transport): List<HourlyRow>
    fun queryRecentFlows(limit: Int): List<Connection>
    fun prune(detailsCutoffMs: Long, hourlyCutoffUtc: Long)
    fun recordSessionStart(at: Long)
    fun recordSessionEnd(at: Long)
    fun querySessions(sinceMs: Long): List<SessionWindow>
    fun clearAll()
}

// Pure JVM-testable batched history aggregator with opt-in persistence, generation-safe clearing,
// timezone-aware queries, and late-domain handling without double-counting.
class HistoryEngine(
    private val backend: HistoryBackend,
    @Volatile var mode: HistoryMode = HistoryMode.MEMORY_ONLY,
    @Volatile var detailRetentionDays: Int = 7,
    @Volatile var hourlyRetentionDays: Int = 30
) {
    private val lock = Any()
    private var pendingHourly = mutableMapOf<HourlyKey, HourlyRow>()
    private var pendingFlows = LinkedHashMap<Long, Pair<Long, Connection>>()
    private val unresolved = LinkedHashMap<Long, MutableMap<HourlyKey, HourlyRow>>()
    private data class Batch(val hours: Map<HourlyKey, HourlyRow>, val flows: Map<Long, Pair<Long, Connection>>)
    private var retry: Batch? = null
    val omitted = AtomicLong()
    @Volatile private var lastPrune = 0L

    companion object {
        const val HOUR_MS = 3_600_000L
        const val DAY_MS = 86_400_000L
        fun hourUtc(timestampMs: Long): Long = Math.floorDiv(timestampMs, HOUR_MS) * HOUR_MS
    }

    fun recordDelta(delta: FlowDelta) {
        if (mode != HistoryMode.LOCAL_DISK) return
        val hour = hourUtc(delta.time)
        synchronized(lock) {
            if (mode != HistoryMode.LOCAL_DISK) return
            if (pendingFlows.size >= 16384 && delta.flowId !in pendingFlows || pendingHourly.size >= 32768) {
                omitted.incrementAndGet()
                return
            }
            if (delta.allowed) {
                val key = HourlyKey(
                    hourUtc = hour,
                    pkg = delta.pkg,
                    installTime = delta.installTime,
                    link = delta.link,
                    country = delta.country ?: "",
                    domain = delta.domain ?: ""
                )
                fun add(k: HourlyKey, rx: Long, tx: Long, count: Long) {
                    val prior = pendingHourly[k]
                    pendingHourly[k] = HourlyRow(k, (prior?.rxBytes ?: 0) + rx,
                        (prior?.txBytes ?: 0) + tx, (prior?.flows ?: 0) + count)
                }
                if (key.domain.isEmpty()) {
                    val parts = unresolved.getOrPut(delta.flowId) { mutableMapOf() }
                    val old = parts[key]
                    parts[key] = HourlyRow(key, (old?.rxBytes ?: 0) + delta.rxDelta,
                        (old?.txBytes ?: 0) + delta.txDelta, (old?.flows ?: 0) + if (delta.isNewFlow) 1 else 0)
                    if (unresolved.size > 2048) unresolved.remove(unresolved.keys.first())
                } else {
                    unresolved.remove(delta.flowId)?.values?.forEach { row ->
                        add(row.key, -row.rxBytes, -row.txBytes, -row.flows)
                        add(row.key.copy(domain = key.domain), row.rxBytes, row.txBytes, row.flows)
                    }
                }
                val prev = pendingHourly[key]
                pendingHourly[key] = HourlyRow(
                    key = key,
                    rxBytes = (prev?.rxBytes ?: 0L) + delta.rxDelta,
                    txBytes = (prev?.txBytes ?: 0L) + delta.txDelta,
                    flows = (prev?.flows ?: 0L) + if (delta.isNewFlow) 1L else 0L
                )
            }
            val existing = pendingFlows[delta.flowId]?.second
            val updated = if (existing != null) {
                existing.copy(
                    time = maxOf(existing.time, delta.time),
                    domain = existing.domain ?: delta.domain,
                    domainSource = existing.domainSource ?: delta.domainSource,
                    country = existing.country ?: delta.country,
                    usage = existing.usage + Usage(down = delta.rxDelta, up = delta.txDelta),
                    packets = existing.packets + delta.packetsDelta
                )
            } else {
                Connection(
                    flowId = delta.flowId,
                    time = delta.time,
                    pkg = delta.pkg,
                    address = delta.address,
                    link = delta.link,
                    port = delta.port,
                    protocol = delta.protocol,
                    allowed = delta.allowed,
                    usage = Usage(down = delta.rxDelta, up = delta.txDelta),
                    packets = delta.packetsDelta,
                    domain = delta.domain,
                    country = delta.country,
                    domainSource = delta.domainSource
                )
            }
            pendingFlows[delta.flowId] = delta.installTime to updated
        }
    }

    private fun write(batch: Batch) {
        val flows = batch.flows
        backend.writeBatch(batch.hours.values.toList(), flows.values.map { it.second },
            flows.mapValues { it.value.first }, flows.keys.toList())
    }

    @Synchronized fun flush(now: Long = System.currentTimeMillis()) {
        if (mode != HistoryMode.LOCAL_DISK) return
        retry?.let {
            write(it)
            retry = null
        }
        val batch = synchronized(lock) {
            if (pendingHourly.isEmpty() && pendingFlows.isEmpty()) null else {
                val old = Batch(pendingHourly, pendingFlows)
                pendingHourly = mutableMapOf()
                pendingFlows = LinkedHashMap()
                old
            }
        }
        if (batch != null) {
            retry = batch
            write(batch)
            retry = null
        }
        if (lastPrune == 0L || now - lastPrune !in 0 until HOUR_MS) {
            backend.prune(now - detailRetentionDays.coerceIn(1, 30) * DAY_MS,
                hourUtc(now - hourlyRetentionDays.coerceIn(1, 90) * DAY_MS))
            lastPrune = now
        }
    }

    fun requestPrune() { lastPrune = 0L }

    @Synchronized fun discardPending() {
        retry = null
        synchronized(lock) {
            unresolved.clear()
            pendingHourly.clear()
            pendingFlows.clear()
        }
    }

    @Synchronized fun clearAll() {
        discardPending()
        backend.clearAll()
    }

    fun markSessionStart(at: Long) {
        if (mode == HistoryMode.LOCAL_DISK) backend.recordSessionStart(at)
    }

    fun markSessionEnd(at: Long) {
        if (mode == HistoryMode.LOCAL_DISK) backend.recordSessionEnd(at)
    }

    fun summarize(
        period: Period,
        transport: Transport,
        now: Long = System.currentTimeMillis(),
        zone: ZoneId = ZoneId.systemDefault(),
        byBytes: Boolean = true,
        filterPkg: String? = null
    ): HistorySummary {
        flush(now)
        val startMs = period.start(java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate(), zone)
        val startHour = hourUtc(startMs)
        val endHour = hourUtc(now) + HOUR_MS
        if (backend is SqliteHistoryBackend && filterPkg == null) {
            return backend.summary(startHour, endHour, transport, byBytes)
        }
        val rows = backend.queryHourly(startHour, endHour, transport)
            .let { list -> if (filterPkg != null) list.filter { it.key.pkg == filterPkg } else list }

        var rx = 0L
        var tx = 0L
        var flows = 0L
        var knownDomainFlows = 0L
        val byHour = sortedMapOf<Long, Long>()
        val domainMap = mutableMapOf<String, Pair<Long, Long>>() // count, bytes
        val countryMap = mutableMapOf<String, Pair<Long, Long>>()
        val appMap = mutableMapOf<String, Usage>()

        for (r in rows) {
            rx += r.rxBytes
            tx += r.txBytes
            flows += r.flows
            if (r.key.domain.isNotEmpty()) {
                knownDomainFlows += r.flows
                val prev = domainMap[r.key.domain] ?: (0L to 0L)
                domainMap[r.key.domain] = (prev.first + r.flows) to (prev.second + r.total)
            }
            if (r.key.country.isNotEmpty()) {
                val prev = countryMap[r.key.country] ?: (0L to 0L)
                countryMap[r.key.country] = (prev.first + r.flows) to (prev.second + r.total)
            }
            byHour[r.key.hourUtc] = (byHour[r.key.hourUtc] ?: 0L) + r.total
            appMap[r.key.pkg] = (appMap[r.key.pkg] ?: Usage()) + Usage(down = r.rxBytes, up = r.txBytes)
        }

        // Keep both rankings available without sorting all domains on the UI thread.
        fun topFrom(map: Map<String, Pair<Long, Long>>): List<Destination> {
            val rows = map.entries.map { Destination(it.key, it.value.first.toInt(), it.value.second) }
            fun ranked(bytes: Boolean) = rows.sortedWith(
                compareByDescending<Destination> { if (bytes) it.total else it.count.toLong() }.thenBy { it.key }
            ).take(10)
            return (ranked(byBytes) + ranked(!byBytes)).distinctBy { it.key }
        }

        return HistorySummary(
            totalRx = rx,
            totalTx = tx,
            totalFlows = flows,
            knownDomainFlows = knownDomainFlows,
            hourlyBuckets = byHour.entries.map { it.key to it.value },
            topDomains = topFrom(domainMap),
            topCountries = topFrom(countryMap),
            byApp = appMap
        )
    }

    fun recentFlows(limit: Int = 100): List<Connection> {
        flush()
        return backend.queryRecentFlows(limit)
    }

    fun sessions(sinceMs: Long): List<SessionWindow> = backend.querySessions(sinceMs)
}

class InMemoryHistoryBackend : HistoryBackend {
    val hourly = mutableMapOf<HourlyKey, HourlyRow>()
    val flows = LinkedHashMap<Long, Connection>()
    val sessions = mutableListOf<SessionWindow>()

    @Synchronized override fun upsertHourlyBatch(rows: List<HourlyRow>) {
        for (r in rows) {
            val prev = hourly[r.key]
            hourly[r.key] = HourlyRow(
                key = r.key,
                rxBytes = (prev?.rxBytes ?: 0L) + r.rxBytes,
                txBytes = (prev?.txBytes ?: 0L) + r.txBytes,
                flows = (prev?.flows ?: 0L) + r.flows
            )
        }
    }

    @Synchronized override fun upsertFlowBatch(
        flows: List<Connection>,
        installTimes: Map<Long, Long>,
        flowIds: List<Long>
    ) {
        for (i in flows.indices) {
            val id = flowIds[i]
            val incoming = flows[i]
            val prev = this.flows[id]
            this.flows[id] = if (prev != null) {
                prev.copy(
                    time = maxOf(prev.time, incoming.time),
                    domain = prev.domain ?: incoming.domain,
                    domainSource = prev.domainSource ?: incoming.domainSource,
                    country = prev.country ?: incoming.country,
                    usage = prev.usage + incoming.usage,
                    packets = prev.packets + incoming.packets
                )
            } else incoming
        }
    }

    @Synchronized override fun queryHourly(startHourUtc: Long, endHourUtc: Long, transport: Transport): List<HourlyRow> =
        hourly.values.filter {
            it.key.hourUtc in startHourUtc until endHourUtc && transport.accepts(it.key.link)
        }

    @Synchronized override fun queryRecentFlows(limit: Int): List<Connection> =
        flows.values.sortedByDescending { it.time }.take(limit)

    @Synchronized override fun prune(detailsCutoffMs: Long, hourlyCutoffUtc: Long) {
        flows.entries.removeAll { it.value.time < detailsCutoffMs }
        hourly.entries.removeAll { it.key.hourUtc < hourlyCutoffUtc }
        sessions.removeAll { (it.endedAt ?: it.startedAt) < hourlyCutoffUtc }
    }

    @Synchronized override fun recordSessionStart(at: Long) {
        sessions.add(SessionWindow(at, null))
    }

    @Synchronized override fun recordSessionEnd(at: Long) {
        val last = sessions.lastOrNull()
        if (last != null && last.endedAt == null) sessions[sessions.lastIndex] = last.copy(endedAt = at)
    }

    @Synchronized override fun querySessions(sinceMs: Long): List<SessionWindow> =
        sessions.filter { (it.endedAt ?: Long.MAX_VALUE) >= sinceMs }

    @Synchronized override fun clearAll() {
        hourly.clear()
        flows.clear()
        sessions.clear()
    }
}

private class NetScopeDbHelper(context: Context) : SQLiteOpenHelper(context, "netscope_history.db", null, 1) {
    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE hourly_stats (
                hour_utc INTEGER NOT NULL,
                pkg TEXT NOT NULL,
                install_time INTEGER NOT NULL,
                link TEXT NOT NULL,
                country TEXT NOT NULL,
                domain TEXT NOT NULL,
                rx_bytes INTEGER NOT NULL,
                tx_bytes INTEGER NOT NULL,
                flows INTEGER NOT NULL,
                PRIMARY KEY (hour_utc, pkg, install_time, link, country, domain)
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_hourly_time ON hourly_stats(hour_utc)")
        db.execSQL(
            """
            CREATE TABLE flow_details (
                flow_id INTEGER PRIMARY KEY,
                updated_at INTEGER NOT NULL,
                pkg TEXT NOT NULL,
                install_time INTEGER NOT NULL,
                link TEXT NOT NULL,
                address TEXT NOT NULL,
                port INTEGER NOT NULL,
                protocol INTEGER NOT NULL,
                allowed INTEGER NOT NULL,
                domain TEXT,
                domain_source TEXT,
                country TEXT,
                rx_bytes INTEGER NOT NULL,
                tx_bytes INTEGER NOT NULL,
                packets INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_flow_time ON flow_details(updated_at DESC)")
        db.execSQL(
            """
            CREATE TABLE session_windows (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started_at INTEGER NOT NULL,
                ended_at INTEGER
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Future schema migrations go here without dropping user rules.
    }
}

class SqliteHistoryBackend(context: Context) : HistoryBackend {
    private val helper = NetScopeDbHelper(context.applicationContext)

    // Read one consistent snapshot and keep the 30-day cursor off the UI thread.
    fun summary(start: Long, end: Long, transport: Transport, byBytes: Boolean): HistorySummary {
        val db = helper.writableDatabase
        val where = "hour_utc >= ? AND hour_utc < ?" + when (transport) {
            Transport.WIFI -> " AND link = 'WIFI'"
            Transport.CELL -> " AND link = 'CELL'"
            else -> ""
        }
        val args = arrayOf(start.toString(), end.toString())
        fun destinations(country: Boolean): List<Destination> {
            val field = if (country) "country" else "domain"
            fun ranked(bytes: Boolean): List<Destination> {
                val order = if (bytes) "volume" else "n"
                val sql = """SELECT $field, SUM(flows) AS n, SUM(rx_bytes+tx_bytes) AS volume
                    FROM hourly_stats WHERE $where AND $field <> ''
                    GROUP BY $field ORDER BY $order DESC, $field LIMIT 10"""
                return db.rawQuery(sql, args).use { c ->
                    buildList { while (c.moveToNext()) add(Destination(c.getString(0), c.getInt(1), c.getLong(2))) }
                }
            }
            return (ranked(byBytes) + ranked(!byBytes)).distinctBy { it.key }
        }
        return db.transaction(exclusive = false) {
            val apps = mutableMapOf<String, Usage>()
            db.rawQuery("SELECT pkg, SUM(rx_bytes), SUM(tx_bytes) FROM hourly_stats WHERE $where GROUP BY pkg", args).use { c ->
                while (c.moveToNext()) apps[c.getString(0)] = Usage(c.getLong(1), c.getLong(2))
            }
            val buckets = mutableListOf<Pair<Long, Long>>()
            var flows = 0L
            var known = 0L
            db.rawQuery("""SELECT hour_utc, SUM(rx_bytes+tx_bytes), SUM(flows),
                SUM(CASE WHEN domain <> '' THEN flows ELSE 0 END)
                FROM hourly_stats WHERE $where GROUP BY hour_utc ORDER BY hour_utc""", args).use { c ->
                while (c.moveToNext()) {
                    buckets.add(c.getLong(0) to c.getLong(1))
                    flows += c.getLong(2)
                    known += c.getLong(3)
                }
            }
            val result = HistorySummary(apps.values.sumOf { it.down }, apps.values.sumOf { it.up },
                flows, known, buckets, destinations(false), destinations(true), apps)
            result
        }
    }

    override fun writeBatch(rows: List<HourlyRow>, flows: List<Connection>, installs: Map<Long, Long>, ids: List<Long>) {
        helper.writableDatabase.transaction {
            if (rows.isNotEmpty()) writeHours(this, rows)
            if (flows.isNotEmpty()) writeFlows(this, flows, installs, ids)
        }
    }

    override fun upsertHourlyBatch(rows: List<HourlyRow>) {
        if (rows.isNotEmpty()) helper.writableDatabase.transaction { writeHours(this, rows) }
    }

    private fun writeHours(db: SQLiteDatabase, rows: List<HourlyRow>) {
        db.compileStatement(
                """
                INSERT OR IGNORE INTO hourly_stats (hour_utc, pkg, install_time, link, country, domain, rx_bytes, tx_bytes, flows)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)

                """.trimIndent()
        ).use { stmt ->
            for (r in rows) {
                stmt.clearBindings()
                stmt.bindLong(1, r.key.hourUtc)
                stmt.bindString(2, r.key.pkg)
                stmt.bindLong(3, r.key.installTime)
                stmt.bindString(4, r.key.link.name)
                stmt.bindString(5, r.key.country)
                stmt.bindString(6, r.key.domain)
                stmt.bindLong(7, r.rxBytes)
                stmt.bindLong(8, r.txBytes)
                stmt.bindLong(9, r.flows)
                if (stmt.executeInsert() == -1L) db.execSQL(
                    """UPDATE hourly_stats SET rx_bytes=rx_bytes+?, tx_bytes=tx_bytes+?, flows=flows+?
                       WHERE hour_utc=? AND pkg=? AND install_time=? AND link=? AND country=? AND domain=?""",
                    arrayOf<Any>(r.rxBytes, r.txBytes, r.flows, r.key.hourUtc, r.key.pkg, r.key.installTime,
                        r.key.link.name, r.key.country, r.key.domain)
                )
            }
        }
    }

    override fun upsertFlowBatch(flows: List<Connection>, installTimes: Map<Long, Long>, flowIds: List<Long>) {
        if (flows.isNotEmpty()) helper.writableDatabase.transaction { writeFlows(this, flows, installTimes, flowIds) }
    }

    private fun writeFlows(db: SQLiteDatabase, flows: List<Connection>, installTimes: Map<Long, Long>, flowIds: List<Long>) {
        db.compileStatement(
                """
                INSERT OR IGNORE INTO flow_details (flow_id, updated_at, pkg, install_time, link, address, port, protocol, allowed, domain, domain_source, country, rx_bytes, tx_bytes, packets)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)

                """.trimIndent()
        ).use { stmt ->
            for (i in flows.indices) {
                val id = flowIds[i]
                val c = flows[i]
                stmt.clearBindings()
                stmt.bindLong(1, id)
                stmt.bindLong(2, c.time)
                stmt.bindString(3, c.pkg)
                stmt.bindLong(4, installTimes[id] ?: 0L)
                stmt.bindString(5, c.link.name)
                stmt.bindString(6, c.address)
                stmt.bindLong(7, c.port.toLong())
                stmt.bindLong(8, c.protocol.toLong())
                stmt.bindLong(9, if (c.allowed) 1L else 0L)
                if (c.domain != null) stmt.bindString(10, c.domain) else stmt.bindNull(10)
                if (c.domainSource != null) stmt.bindString(11, c.domainSource) else stmt.bindNull(11)
                if (c.country != null) stmt.bindString(12, c.country) else stmt.bindNull(12)
                stmt.bindLong(13, c.usage.down)
                stmt.bindLong(14, c.usage.up)
                stmt.bindLong(15, c.packets)
                if (stmt.executeInsert() == -1L) db.execSQL(
                    """UPDATE flow_details SET updated_at=MAX(updated_at,?), domain=COALESCE(domain,?),
                       domain_source=COALESCE(domain_source,?), country=COALESCE(country,?),
                       rx_bytes=rx_bytes+?, tx_bytes=tx_bytes+?, packets=packets+? WHERE flow_id=?""",
                    arrayOf<Any?>(c.time, c.domain, c.domainSource, c.country, c.usage.down, c.usage.up, c.packets, id)
                )
            }
        }
    }

    override fun queryHourly(startHourUtc: Long, endHourUtc: Long, transport: Transport): List<HourlyRow> {
        val db = helper.readableDatabase
        val out = mutableListOf<HourlyRow>()
        val args = arrayOf(startHourUtc.toString(), endHourUtc.toString())
        db.rawQuery(
            """SELECT hour_utc, pkg, install_time, link, country, domain, rx_bytes, tx_bytes, flows
                FROM hourly_stats WHERE hour_utc >= ? AND hour_utc < ?""" + when (transport) {
                Transport.WIFI -> " AND link = 'WIFI'"
                Transport.CELL -> " AND link = 'CELL'"
                else -> ""
            },
            args
        ).use { cur ->
            while (cur.moveToNext()) {
                val link = runCatching { Link.valueOf(cur.getString(3)) }.getOrDefault(Link.OTHER)
                if (!transport.accepts(link)) continue
                out.add(
                    HourlyRow(
                        key = HourlyKey(
                            hourUtc = cur.getLong(0),
                            pkg = cur.getString(1),
                            installTime = cur.getLong(2),
                            link = link,
                            country = cur.getString(4),
                            domain = cur.getString(5)
                        ),
                        rxBytes = cur.getLong(6),
                        txBytes = cur.getLong(7),
                        flows = cur.getLong(8)
                    )
                )
            }
        }
        return out
    }

    override fun queryRecentFlows(limit: Int): List<Connection> {
        val db = helper.readableDatabase
        val out = mutableListOf<Connection>()
        db.rawQuery(
            "SELECT updated_at, pkg, address, link, port, protocol, allowed, domain, domain_source, country, rx_bytes, tx_bytes, packets, flow_id FROM flow_details ORDER BY updated_at DESC LIMIT ?",
            arrayOf(limit.toString())
        ).use { cur ->
            while (cur.moveToNext()) {
                val link = runCatching { Link.valueOf(cur.getString(3)) }.getOrDefault(Link.OTHER)
                out.add(
                    Connection(
                        time = cur.getLong(0),
                        pkg = cur.getString(1),
                        address = cur.getString(2),
                        link = link,
                        port = cur.getInt(4),
                        protocol = cur.getInt(5),
                        allowed = cur.getInt(6) != 0,
                        usage = Usage(down = cur.getLong(10), up = cur.getLong(11)),
                        packets = cur.getLong(12), flowId = cur.getLong(13),
                        domain = if (cur.isNull(7)) null else cur.getString(7),
                        domainSource = if (cur.isNull(8)) null else cur.getString(8),
                        country = if (cur.isNull(9)) null else cur.getString(9)
                    )
                )
            }
        }
        return out
    }

    override fun prune(detailsCutoffMs: Long, hourlyCutoffUtc: Long) {
        val db = helper.writableDatabase
        db.delete("flow_details", "updated_at < ?", arrayOf(detailsCutoffMs.toString()))
        db.delete("session_windows", "COALESCE(ended_at, started_at) < ?", arrayOf(hourlyCutoffUtc.toString()))
        db.delete("hourly_stats", "hour_utc < ?", arrayOf(hourlyCutoffUtc.toString()))
    }

    override fun recordSessionStart(at: Long) {
        val cv = ContentValues().apply { put("started_at", at) }
        helper.writableDatabase.insert("session_windows", null, cv)
    }

    override fun recordSessionEnd(at: Long) {
        helper.writableDatabase.execSQL(
            "UPDATE session_windows SET ended_at = ? WHERE id = (SELECT MAX(id) FROM session_windows WHERE ended_at IS NULL)",
            arrayOf(at)
        )
    }

    override fun querySessions(sinceMs: Long): List<SessionWindow> {
        val out = mutableListOf<SessionWindow>()
        helper.readableDatabase.rawQuery(
            "SELECT started_at, ended_at FROM session_windows WHERE ended_at IS NULL OR ended_at >= ? ORDER BY started_at DESC LIMIT 64",
            arrayOf(sinceMs.toString())
        ).use { cur ->
            while (cur.moveToNext()) {
                out.add(SessionWindow(cur.getLong(0), if (cur.isNull(1)) null else cur.getLong(1)))
            }
        }
        return out
    }

    override fun clearAll() {
        val db = helper.writableDatabase
        db.transaction {
            db.delete("hourly_stats", null, null)
            db.delete("flow_details", null, null)
            db.delete("session_windows", null, null)
        }
    }
}

class HistoryStore private constructor(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("netscope_prefs", Context.MODE_PRIVATE)
    private val backend = SqliteHistoryBackend(context.applicationContext)
    private val executor = Executors.newSingleThreadScheduledExecutor()
    private val scheduled = AtomicBoolean()
    private var retryCount = 0
    private var sessionOpen = false

    val engine = HistoryEngine(
        backend = backend,
        mode = if (prefs.getBoolean("history_disk", false)) HistoryMode.LOCAL_DISK else HistoryMode.MEMORY_ONLY,
        detailRetentionDays = prefs.getInt("history_detail_days", 7),
        hourlyRetentionDays = prefs.getInt("history_hourly_days", 30)
    )

    init { if (isDiskEnabled()) flushAsync() }

    internal fun scheduleWrite() {
        if (!isDiskEnabled() || !scheduled.compareAndSet(false, true)) return
        executor.schedule({
            scheduled.set(false)
            writePending()
        }, 5, TimeUnit.SECONDS)
    }

    private fun writePending() {
        if (!isDiskEnabled()) return
        try {
            for (batch in Firewall.log.drain()) engine.recordDelta(batch.freeze())
            engine.flush()
            retryCount = 0
        } catch (e: android.database.SQLException) {
            android.util.Log.w("NetScope", "History transaction failed", e)
            if (retryCount < 3) {
                retryCount++
                executor.schedule(::writePending, 5L shl retryCount, TimeUnit.SECONDS)
            }
        }
    }

    fun isDiskEnabled(): Boolean = engine.mode == HistoryMode.LOCAL_DISK

    fun setDiskEnabled(enabled: Boolean) {
        if (enabled == isDiskEnabled()) return
        engine.mode = if (enabled) HistoryMode.LOCAL_DISK else HistoryMode.MEMORY_ONLY
        if (!enabled) {
            Firewall.log.drain()
            executor.execute { engine.discardPending() }
        } else flushAsync()
        prefs.edit { putBoolean("history_disk", enabled) }
    }

    fun setRetention(detailDays: Int, hourlyDays: Int) {
        engine.detailRetentionDays = detailDays.coerceIn(1, 30)
        engine.hourlyRetentionDays = hourlyDays.coerceIn(7, 90)
        engine.requestPrune()
        flushAsync()
        prefs.edit {
            putInt("history_detail_days", engine.detailRetentionDays)
            putInt("history_hourly_days", engine.hourlyRetentionDays)
        }
    }

    fun markSessionStart(at: Long) = executor.execute {
        if (isDiskEnabled()) runCatching {
            if (sessionOpen) engine.markSessionEnd(at)
            engine.markSessionStart(at)
            sessionOpen = true
        }.onFailure { android.util.Log.w("NetScope", "Session start failed", it) }
    }

    fun markSessionEnd(at: Long) = executor.execute {
        if (sessionOpen) runCatching {
            backend.recordSessionEnd(at)
            sessionOpen = false
        }.onFailure { android.util.Log.w("NetScope", "Session end failed", it) }
        writePending()
    }

    fun flushAsync() = executor.execute(::writePending)
    fun flushBeforeRead() = executor.submit(::writePending).get()

    suspend fun clearAll() = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        executor.submit { sessionOpen = false; engine.clearAll() }.get()
    }

    companion object {
        @Volatile private var instance: HistoryStore? = null
        fun get(context: Context): HistoryStore = instance ?: synchronized(this) {
            instance ?: HistoryStore(context.applicationContext).also { instance = it }
        }
    }
}
