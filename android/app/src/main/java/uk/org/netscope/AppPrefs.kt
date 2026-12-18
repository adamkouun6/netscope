package uk.org.netscope

import androidx.core.content.edit

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class ThemeMode { DARK, LIGHT, SYSTEM }
enum class AppLanguage(val tag: String, val label: String) {
    UK("uk", "Українська"),
    EN("en", "English")
}

enum class SensoryMode { SILENT, VIBE_ONLY, SUBTLE, PRO }
enum class HapticIntensity(val amp: Int) { LIGHT(70), MEDIUM(145), CRISP(235) }

data class UserSettings(
    val theme: ThemeMode = ThemeMode.DARK,
    val language: AppLanguage = AppLanguage.UK,
    val autoStartOnBoot: Boolean = false,
    val showSystemApps: Boolean = false,
    val diskHistoryEnabled: Boolean = false,
    val detailRetentionDays: Int = 7,
    val hourlyRetentionDays: Int = 30,
    val apiBaseUrl: String = DEFAULT_API_BASE,
    val favorites: Set<String> = emptySet(),
    val sensoryMode: SensoryMode = SensoryMode.VIBE_ONLY,
    val hapticIntensity: HapticIntensity = HapticIntensity.MEDIUM,
    val nightQuiet: Boolean = true,
    val reduceMotion: Boolean = false,
    val activePreset: String = "normal",
    val lockdownActive: Boolean = false,
    val tipBannerDismissed: Boolean = false,
    val whitelistExceptions: Set<String> = DEFAULT_EXCEPTIONS,
    val notifyNewApps: Boolean = false,
    val screenOffDelaySec: Int = 60,
    /** Experimental (off by default): route every app except NetScope through the firewall. */
    val protectWholeDevice: Boolean = false
) {
    companion object {
        const val DEFAULT_API_BASE = "https://netscope.org.uk"
        val DEFAULT_EXCEPTIONS = setOf(
            "org.thoughtcrime.securesms",
            "com.ftband.mono",
            "ua.gov.diia.app",
            "org.telegram.messenger"
        )
    }
}

class AppPrefs private constructor(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("netscope_prefs", Context.MODE_PRIVATE)
    private val _settings = MutableStateFlow(load())
    val settings: StateFlow<UserSettings> = _settings

    // Display preferences only. Never persist a running session or firewall consent.
    var liveCompact: Boolean
        get() = prefs.getBoolean("live_compact", false)
        set(value) = prefs.edit { putBoolean("live_compact", value) }
    var liveWindow: String?
        get() = prefs.getString("live_window", null)
        set(value) = prefs.edit { putString("live_window", value) }

    private fun load(): UserSettings = UserSettings(
        theme = runCatching { ThemeMode.valueOf(prefs.getString("theme", "DARK") ?: "DARK") }.getOrDefault(ThemeMode.DARK),
        language = runCatching { AppLanguage.valueOf(prefs.getString("language", "UK") ?: "UK") }.getOrDefault(AppLanguage.UK),
        autoStartOnBoot = prefs.getBoolean("auto_start_boot", false),
        showSystemApps = prefs.getBoolean("show_system_apps", false),
        diskHistoryEnabled = prefs.getBoolean("history_disk", false),
        detailRetentionDays = prefs.getInt("history_detail_days", 7),
        hourlyRetentionDays = prefs.getInt("history_hourly_days", 30),
        apiBaseUrl = prefs.getString("api_base_url", UserSettings.DEFAULT_API_BASE)
            ?.trim()?.trimEnd('/')
            ?.let { if (it == "https://netscope.org.ua") UserSettings.DEFAULT_API_BASE else it }
            ?.takeIf { it.startsWith("https://") } // plain http is never used for lookups
            ?: UserSettings.DEFAULT_API_BASE,
        favorites = prefs.getStringSet("favorites", emptySet())?.toSet() ?: emptySet(),
        sensoryMode = runCatching { SensoryMode.valueOf(prefs.getString("sensory_mode", "VIBE_ONLY") ?: "VIBE_ONLY") }.getOrDefault(SensoryMode.VIBE_ONLY),
        hapticIntensity = runCatching { HapticIntensity.valueOf(prefs.getString("haptic_intensity", "MEDIUM") ?: "MEDIUM") }.getOrDefault(HapticIntensity.MEDIUM),
        nightQuiet = prefs.getBoolean("night_quiet", true),
        reduceMotion = prefs.getBoolean("reduce_motion", false),
        activePreset = prefs.getString("active_preset", "normal") ?: "normal",
        lockdownActive = prefs.getBoolean("lockdown_active", false),
        tipBannerDismissed = prefs.getBoolean("tip_banner_dismissed", false),
        whitelistExceptions = if (prefs.contains("whitelist_exceptions")) {
            prefs.getStringSet("whitelist_exceptions", emptySet())?.toSet() ?: emptySet()
        } else UserSettings.DEFAULT_EXCEPTIONS,
        notifyNewApps = prefs.getBoolean("notify_new_apps", false),
        screenOffDelaySec = prefs.getInt("screen_off_delay_sec", 60).coerceIn(0, 300),
        protectWholeDevice = prefs.getBoolean("protect_whole_device", false)
    )

    fun update(transform: (UserSettings) -> UserSettings) {
        val next = transform(_settings.value)
        _settings.value = next
        prefs.edit {
            putString("theme", next.theme.name)
            putString("language", next.language.name)
            putBoolean("auto_start_boot", next.autoStartOnBoot)
            putBoolean("show_system_apps", next.showSystemApps)
            putBoolean("history_disk", next.diskHistoryEnabled)
            putInt("history_detail_days", next.detailRetentionDays)
            putInt("history_hourly_days", next.hourlyRetentionDays)
            putString("api_base_url", next.apiBaseUrl)
            putStringSet("favorites", next.favorites)
            putString("sensory_mode", next.sensoryMode.name)
            putString("haptic_intensity", next.hapticIntensity.name)
            putBoolean("night_quiet", next.nightQuiet)
            putBoolean("reduce_motion", next.reduceMotion)
            putString("active_preset", next.activePreset)
            putBoolean("lockdown_active", next.lockdownActive)
            putBoolean("tip_banner_dismissed", next.tipBannerDismissed)
            putStringSet("whitelist_exceptions", next.whitelistExceptions)
            putBoolean("notify_new_apps", next.notifyNewApps)
            putInt("screen_off_delay_sec", next.screenOffDelaySec)
            putBoolean("protect_whole_device", next.protectWholeDevice)
        }
        val store = HistoryStore.get(appContext)
        store.setDiskEnabled(next.diskHistoryEnabled)
        store.setRetention(next.detailRetentionDays, next.hourlyRetentionDays)
    }

    companion object {
        @Volatile private var instance: AppPrefs? = null
        fun get(context: Context): AppPrefs = instance ?: synchronized(this) {
            instance ?: AppPrefs(context.applicationContext).also { instance = it }
        }
    }
}
