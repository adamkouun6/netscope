package uk.org.netscope

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Signed blocklists from netscope.org.uk/blocklists/v1. Only the key embedded in
 * [BlocklistManifests.TRUSTED_SPKI_BASE64] is trusted; older manifests are refused; every file
 * is checked against the manifest's SHA-256 before use. Domains are matched on the phone.
 */
object Blocklists {
    private const val BASE = "https://netscope.org.uk/blocklists/v1/"
    private const val PREFS = "blocklists"
    private const val BUNDLE = "manifest.bundle.json"
    const val STALE_AFTER_MS = 7L * 24 * 3600 * 1000

    data class Status(
        val version: String? = null,
        val updatedAt: Long = 0L,
        val manifest: BlocklistManifest? = null,
        val active: Map<String, Int> = emptyMap(),  // category id -> domains loaded
        val updating: Boolean = false,
        val error: String? = null
    ) {
        val stale: Boolean get() = updatedAt > 0 && System.currentTimeMillis() - updatedAt > STALE_AFTER_MS
    }

    private val _status = MutableStateFlow(Status())
    val status: StateFlow<Status> = _status
    private val _choice = MutableStateFlow(BlocklistChoice())
    val choice: StateFlow<BlocklistChoice> = _choice

    /** Read on every DNS query from the firewall thread. Replaced atomically. */
    @Volatile var matcher: BlocklistMatcher = BlocklistMatcher.EMPTY
        private set

    private val lock = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile private var initialised = false

    private val http: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .callTimeout(120, TimeUnit.SECONDS)
            .build()
    }

    private fun dir(context: Context) = File(context.filesDir, "blocklists").apply { mkdirs() }

    fun init(context: Context) {
        if (initialised) return
        synchronized(this) {
            if (initialised) return
            initialised = true
            val app = context.applicationContext
            _choice.value = loadChoice(app)
            scope.launch {
                lock.withLock { reloadLocked(app) }
                schedule(app) // after loading: the catch-up decision needs the installed version
            }
        }
    }

    // ---- user choice -------------------------------------------------------------------------

    private fun loadChoice(context: Context): BlocklistChoice {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val ads = p.getString("ads_level", "ads-multi").orEmpty().takeIf { it in BlocklistChoice.ADS_LEVELS } ?: "ads-multi"
        return BlocklistChoice(
            adsLevel = ads,
            threats = p.getBoolean("threats", true),
            vendors = p.getStringSet("vendors", emptySet()).orEmpty().filter { it in BlocklistChoice.VENDORS }.toSet(),
            allowDomains = p.getStringSet("allow_domains", emptySet()).orEmpty().toSet(),
            bypassApps = p.getStringSet("bypass_apps", emptySet()).orEmpty().toSet()
        )
    }

    fun updateChoice(context: Context, transform: (BlocklistChoice) -> BlocklistChoice) {
        val app = context.applicationContext
        val next = transform(_choice.value)
        _choice.value = next
        app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit {
            putString("ads_level", next.adsLevel)
            putBoolean("threats", next.threats)
            putStringSet("vendors", next.vendors)
            putStringSet("allow_domains", next.allowDomains)
            putStringSet("bypass_apps", next.bypassApps)
        }
        scope.launch {
            lock.withLock { reloadLocked(app) }
            // A newly chosen category may not be downloaded yet.
            val missing = next.categoryIds().any { it !in _status.value.active }
            if (missing) update(app)
        }
        Firewall.reconfigure(app) // bypassed apps change the VPN set in whole-device mode
    }

    // ---- loading -----------------------------------------------------------------------------

    private fun installedBundle(context: Context): Pair<BlocklistManifest, Long>? {
        val f = File(dir(context), BUNDLE)
        if (!f.isFile) return null
        return runCatching { BlocklistManifests.verifyBundle(f.readText()).first to f.lastModified() }.getOrNull()
    }

    private fun reloadLocked(context: Context) {
        val installed = installedBundle(context)
        val manifest = installed?.first
        val choice = _choice.value
        val sets = ArrayList<Pair<String, BlocklistSet>>()
        val active = LinkedHashMap<String, Int>()
        if (manifest != null) {
            for (id in choice.categoryIds()) {
                val cat = manifest.category(id) ?: continue
                val file = File(dir(context), cat.file)
                if (!file.isFile) continue
                val set = runCatching {
                    val bytes = file.readBytes()
                    check(BlocklistManifests.sha256Hex(bytes) == cat.sha256) { "checksum" }
                    BlocklistSet.decode(BlocklistSet.gunzip(bytes))
                }.getOrNull() ?: run { file.delete(); null } ?: continue
                sets += id to set
                active[id] = set.size
            }
        }
        matcher = BlocklistMatcher(sets, choice.allowDomains)
        _status.value = _status.value.copy(
            version = manifest?.version, updatedAt = installed?.second ?: 0L, manifest = manifest, active = active
        )
    }

    // ---- updating ----------------------------------------------------------------------------

    private fun get(url: String, maxBytes: Long): ByteArray {
        http.newCall(Request.Builder().url(url).header("Cache-Control", "no-cache").build()).execute().use { r ->
            check(r.isSuccessful) { "HTTP ${r.code}" }
            val body = checkNotNull(r.body) { "empty response" }
            val declared = body.contentLength()
            check(declared <= maxBytes) { "file too large" }
            body.byteStream().use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    check(out.size() <= maxBytes) { "file too large" }
                }
                return out.toByteArray()
            }
        }
    }

    private fun writeAtomically(target: File, bytes: ByteArray) {
        val tmp = File(target.parentFile, target.name + ".tmp")
        tmp.writeBytes(bytes)
        check(tmp.renameTo(target)) { "rename failed" }
    }

    /** Downloads the signed manifest and missing chosen categories. Safe to call concurrently. */
    suspend fun update(context: Context): Boolean = withContext(Dispatchers.IO) {
        val app = context.applicationContext
        lock.withLock {
            _status.value = _status.value.copy(updating = true, error = null)
            val result = runCatching {
                val bundleText = String(get(BASE + BUNDLE, 512L * 1024), Charsets.UTF_8)
                val (manifest, _) = BlocklistManifests.verifyBundle(bundleText)
                val installedVersion = installedBundle(app)?.first?.version
                if (!BlocklistManifests.acceptable(manifest.version, installedVersion)) {
                    throw BlocklistManifests.Rejected("older than installed ($installedVersion)")
                }
                val d = dir(app)
                for (id in _choice.value.categoryIds()) {
                    val cat = manifest.category(id) ?: continue
                    val file = File(d, cat.file)
                    if (file.isFile && BlocklistManifests.sha256Hex(file.readBytes()) == cat.sha256) continue
                    val bytes = get(BASE + cat.file, (cat.bytes + (1 shl 20)).coerceAtMost(48L shl 20))
                    check(BlocklistManifests.sha256Hex(bytes) == cat.sha256) { "checksum mismatch for ${cat.id}" }
                    BlocklistSet.decode(BlocklistSet.gunzip(bytes)) // structural check before it is trusted
                    writeAtomically(file, bytes)
                }
                // The manifest is installed only after its files: a crash never leaves a manifest without data.
                writeAtomically(File(d, BUNDLE), bundleText.toByteArray(Charsets.UTF_8))
                val keep = manifest.categories.map { it.file }.toSet()
                d.listFiles()?.forEach { f ->
                    if ((f.name.endsWith(".bin.gz") && f.name !in keep) || f.name.endsWith(".tmp")) f.delete()
                }
                reloadLocked(app)
            }
            val error = result.exceptionOrNull()?.let { (it.message ?: it.javaClass.simpleName).take(120) }
            _status.value = _status.value.copy(updating = false, error = error)
            result.isSuccess
        }
    }

    fun updateNow(context: Context) {
        val app = context.applicationContext
        scope.launch { update(app) }
    }

    // ---- scheduling --------------------------------------------------------------------------

    private const val JOB_DAILY = 0x4e53_0001
    private const val JOB_CATCH_UP = 0x4e53_0002

    /**
     * Daily refresh on unmetered networks only (lists change every day and are a few MB).
     * If they get older than 7 days, one catch-up run is allowed on any network.
     */
    fun schedule(context: Context) {
        val js = context.getSystemService(JobScheduler::class.java) ?: return
        val component = ComponentName(context, BlocklistJob::class.java)
        if (js.getPendingJob(JOB_DAILY) == null) {
            js.schedule(JobInfo.Builder(JOB_DAILY, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                .setPeriodic(TimeUnit.HOURS.toMillis(24), TimeUnit.HOURS.toMillis(6))
                .setPersisted(true)
                .build())
        }
        val s = _status.value
        if ((s.updatedAt == 0L || s.stale) && js.getPendingJob(JOB_CATCH_UP) == null) {
            js.schedule(JobInfo.Builder(JOB_CATCH_UP, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY) // first download or >7 days old: any network (a few MB)
                .setBackoffCriteria(TimeUnit.MINUTES.toMillis(30), JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setPersisted(true)
                .build())
        }
    }
}

class BlocklistJob : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onStartJob(params: JobParameters): Boolean {
        Blocklists.init(applicationContext)
        scope.launch {
            val ok = Blocklists.update(applicationContext)
            jobFinished(params, !ok && !params.isPeriodicJob())
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean = true

    private fun JobParameters.isPeriodicJob() = jobId == 0x4e53_0001
}
