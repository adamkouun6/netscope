package uk.org.netscope

import androidx.core.content.edit
import android.content.Context
import android.content.SharedPreferences
import android.os.SystemClock
import java.util.concurrent.Executors
import kotlinx.coroutines.flow.MutableStateFlow

internal object BehaviorStore {
    private lateinit var prefs: SharedPreferences
    private lateinit var app: android.app.Application
    val alerts = MutableStateFlow<List<BehaviorAlert>>(emptyList())
    val notifications = MutableStateFlow(false)
    private var generation = 0L
    val enabled = MutableStateFlow(false)
    val profiles = MutableStateFlow<Map<ProfileKey, Profile>>(emptyMap())
    val eligible = MutableStateFlow<Map<String, ProfileKey>>(emptyMap())
    private val window = BehaviorWindow()
    private var epoch = -1L
    private val writer = Executors.newSingleThreadExecutor()
    private lateinit var database: ProfileDatabase
    private var migrate = false
    private var savedProfiles = emptyMap<ProfileKey, Profile>()
    private var savedEvents = emptyList<BehaviorAlert>()
    private var posted: Pair<Int, Long>? = null
    val deadline = MutableStateFlow(0L)
    private fun beginWindow() {
        val now = SystemClock.elapsedRealtime()
        window.begin(epoch, eligible.value, now)
        deadline.value = if (enabled.value && eligible.value.isNotEmpty()) now + WINDOW_MS else 0L
    }
    private var lastSweep = 0L

    @Synchronized fun init(context: Context) {
        if (::prefs.isInitialized) return
        app = context.applicationContext as android.app.Application
        prefs = app.getSharedPreferences("behavior_v1", Context.MODE_PRIVATE)
        database = ProfileDatabase(app)
        enabled.value = prefs.getBoolean("enabled", false)
        if (!enabled.value) {
            if (prefs.getBoolean("clearPending", false)) persist(clear = true)
            return
        }
        notifications.value = prefs.getBoolean("notifications", false)
        alerts.value = prefs.getStringSet("alerts", emptySet()).orEmpty()
            .mapNotNull { BehaviorAlert.decode(it) }.recent(System.currentTimeMillis())
        val saved = mutableMapOf<ProfileKey, Profile>()
        val old = prefs.all.filterValues { it is String }.mapValues { it.value as String }
        migrate = old.isNotEmpty()
        val rows = try {
            if (prefs.getBoolean("clearPending", false)) {
                migrate = true
                emptyMap()
            } else database.read() + old
        } catch (e: android.database.SQLException) {
            android.util.Log.w("NetScope", "Could not read profiles", e)
            old
        }
        for ((name, value) in rows) {
            try {
                val (pkg, installed, link) = name.split('|')
                val samples = value.substringBefore('#').split(';').map { row ->
                    val (time, up, down, flows, idle) = row.split(',').map(String::toLong)
                    Sample(time, up, down, flows, idle)
                }
                val compound = value.substringAfter('#', "").split(',').filter { it.isNotEmpty() }
                    .map { Metric.valueOf(it) }.toSet()
                saved[ProfileKey(pkg, installed.toLong(), Link.valueOf(link))] = Profile(samples, compound)
            } catch (_: IllegalArgumentException) {
                // Drop malformed profiles independently.
            } catch (_: IndexOutOfBoundsException) {
                // Incomplete row.
            }
        }
        savedProfiles = saved
        profiles.value = advanceProfiles(saved, emptyMap(), System.currentTimeMillis())
        if (migrate || saved != profiles.value || alerts.value.size != prefs.getStringSet("alerts", null).orEmpty().size)
            persist(forceNotice = true)
        else writer.execute {
            val current = noticeState(alerts.value, notifications.value)
            posted = current
            updateNotice(current.first)
        }
    }

    @Synchronized fun reset(enable: Boolean = enabled.value) {
        generation++
        enabled.value = false
        profiles.value = emptyMap()
        alerts.value = emptyList()
        if (!enable) notifications.value = false
        enabled.value = enable
        beginWindow()
        persist(clear = true)
    }

    private fun updateNotice(count: Int) {
        try {
            app.updateAlertNotification(count)
        } catch (_: SecurityException) {
            // Android can revoke permission while the VPN is running.
        } catch (error: RuntimeException) {
            android.util.Log.w("NetScope", "Notification service unavailable", error)
        }
    }

    @Synchronized fun setNotifications(on: Boolean) {
        notifications.value = on && enabled.value
        persist(forceNotice = true)
    }

    @Synchronized fun review(event: BehaviorAlert? = null, expected: Boolean? = null) {
        if (!enabled.value) return
        val now = System.currentTimeMillis()
        alerts.value = alerts.value.recent(now).map {
            if (event != null && event != it) it else it.copy(reviewed = true,
                expectedFrom = when (expected) {
                    null -> it.expectedFrom
                    true -> now
                    false -> null
                })
        }
        persist()
    }

    @Synchronized fun session(id: Long, keys: Map<String, ProfileKey>) {
        epoch = id
        eligible.value = keys
        beginWindow()
    }

    fun record(delta: FlowDelta, interactive: Boolean) {
        if (enabled.value) window.record(delta.epoch, delta, interactive)
    }

    fun recordBytes(id: Long, pkg: String, install: Long, link: Link, tx: Long, rx: Long,
        fresh: Boolean, interactive: Boolean) {
        if (enabled.value) window.recordBytes(id, pkg, install, link, tx, rx, fresh, interactive)
    }

    fun tick(elapsed: Long = SystemClock.elapsedRealtime()) {
        val now = System.currentTimeMillis()
        val batch: Map<ProfileKey, Sample>
        val before: Map<ProfileKey, Profile>
        val token: Long
        synchronized(this) {
            if (!enabled.value) return
            if (deadline.value == 0L || elapsed < deadline.value) return
            batch = window.finish(elapsed, now)
            deadline.value = elapsed + WINDOW_MS
            if (batch.isEmpty() && now - lastSweep in 0 until 3_600_000L) return
            lastSweep = now
            before = profiles.value
            token = generation
        }
        val next = advanceProfiles(before, batch, now)
        synchronized(this) {
            if (generation != token || profiles.value !== before) return
            profiles.value = next
            publish(batch.keys, now)
        }
    }

    private fun publish(keys: Set<ProfileKey>, now: Long) {
        val previous = alerts.value.recent(now)
        val fresh = keys.mapNotNull { key ->
            val profile = profiles.value[key] ?: return@mapNotNull null
            val changes = profile.finding(key, previous, now)
            val compound = changes.map { it.metric }.intersect(profile.compound).independent()
            if (changes.isEmpty()) null else BehaviorAlert(key, now, changes, compound = compound)
        }
        alerts.value = (fresh + previous).take(ALERT_LIMIT)
        persist()
    }

    // Immutable snapshots are queued in mutation order. No serialization or Binder call on the caller.
    private fun persist(clear: Boolean = false, forceNotice: Boolean = false) {
        val current = profiles.value
        val events = alerts.value
        val active = enabled.value
        val notify = notifications.value
        writer.execute {
            val rewrite = clear || migrate
            if (clear) {
                prefs.edit(commit = true) {
                    clear()
                    putBoolean("enabled", active)
                    putBoolean("clearPending", true)
                }
            }
            try {
                database.update(savedProfiles, current, rewrite)
                savedProfiles = current
                migrate = false
            } catch (e: android.database.SQLException) {
                android.util.Log.w("NetScope", "Could not persist profiles", e)
                if (rewrite) migrate = true
            }
            prefs.edit {
                putBoolean("enabled", active)
                putBoolean("notifications", notify)
                if (clear || savedEvents != events || forceNotice) {
                    putStringSet("alerts", events.map { it.encode() }.toSet())
                }
                if (rewrite && !migrate) {
                    for ((key, value) in prefs.all) if (value is String) remove(key)
                    remove("clearPending")
                }
            }
            savedEvents = events
            val next = noticeState(events, active && notify)
            if (forceNotice || next != posted || clear) updateNotice(next.first)
            posted = next
        }
    }

    internal fun awaitWrites() = writer.submit {}.get()
}
