package uk.org.netscope

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Local, opt-in per-domain and per-country block rules for monitored apps.
 * Entries are keyed as "<scope>|<value>" where <scope> is either "*" (all monitored apps)
 * or a specific Android package name. Pure-Kotlin matching is JVM-testable.
 */
data class DomainRuleSet(
    val blockedDomains: Set<String> = emptySet(),
    val blockedCountries: Set<String> = emptySet()
) {
    val isEmpty: Boolean get() = blockedDomains.isEmpty() && blockedCountries.isEmpty()
    val totalCount: Int get() = blockedDomains.size + blockedCountries.size

    fun matches(pkg: String, domain: String?, country: String?): Boolean {
        if (isEmpty) return false
        if (country != null && blockedCountries.isNotEmpty()) {
            val cc = country.uppercase(Locale.ROOT)
            if ("*|$cc" in blockedCountries || "$pkg|$cc" in blockedCountries) return true
        }
        if (domain != null && blockedDomains.isNotEmpty()) {
            val host = normalizeDomain(domain) ?: return false
            if (matchesDomain(pkg, host)) return true
        }
        return false
    }

    private fun matchesDomain(pkg: String, host: String): Boolean {
        var cur: String? = host
        while (cur != null) {
            if ("*|$cur" in blockedDomains || "$pkg|$cur" in blockedDomains) return true
            val dot = cur.indexOf('.')
            cur = if (dot > 0 && dot < cur.length - 1) cur.substring(dot + 1) else null
            if (cur != null && '.' !in cur) break
        }
        return false
    }

    companion object {
        fun normalizeDomain(raw: String): String? {
            val d = raw.trim().trimEnd('.').lowercase(Locale.ROOT)
            if (d.length !in 3..253 || '.' !in d) return null
            if (d.all { it in '0'..'9' || it == '.' }) return null
            return d
        }

        fun domainKey(scope: String, domain: String): String? {
            val norm = normalizeDomain(domain) ?: return null
            return "${scope.ifBlank { "*" }}|$norm"
        }

        fun countryKey(scope: String, countryCode: String): String? {
            val cc = countryCode.trim().uppercase(Locale.ROOT)
            if (cc.length != 2 || !cc.all { it in 'A'..'Z' }) return null
            return "${scope.ifBlank { "*" }}|$cc"
        }
    }
}

object DomainRules {
    @Volatile private var prefs: android.content.SharedPreferences? = null
    private val _state = MutableStateFlow(DomainRuleSet())
    val state: StateFlow<DomainRuleSet> = _state

    fun init(context: Context) {
        if (prefs != null) return
        synchronized(this) {
            if (prefs != null) return
            val sp = context.applicationContext.getSharedPreferences("netscope_domain_rules", Context.MODE_PRIVATE)
            prefs = sp
            _state.value = DomainRuleSet(
                blockedDomains = sp.getStringSet("domains", emptySet())?.toSet().orEmpty(),
                blockedCountries = sp.getStringSet("countries", emptySet())?.toSet().orEmpty()
            )
        }
    }

    fun current(): DomainRuleSet = _state.value

    fun matches(pkg: String, domain: String?, country: String?): Boolean =
        _state.value.matches(pkg, domain, country)

    fun blockDomain(context: Context, domain: String, scope: String = "*"): Boolean {
        init(context)
        val key = DomainRuleSet.domainKey(scope, domain) ?: return false
        val next = _state.value.copy(blockedDomains = _state.value.blockedDomains + key)
        save(next)
        return true
    }

    fun unblockDomain(context: Context, key: String) {
        init(context)
        val next = _state.value.copy(blockedDomains = _state.value.blockedDomains - key)
        save(next)
    }

    fun blockCountry(context: Context, countryCode: String, scope: String = "*"): Boolean {
        init(context)
        val key = DomainRuleSet.countryKey(scope, countryCode) ?: return false
        val next = _state.value.copy(blockedCountries = _state.value.blockedCountries + key)
        save(next)
        return true
    }

    fun unblockCountry(context: Context, key: String) {
        init(context)
        val next = _state.value.copy(blockedCountries = _state.value.blockedCountries - key)
        save(next)
    }

    fun replaceAll(context: Context, ruleSet: DomainRuleSet) {
        init(context)
        save(ruleSet)
    }

    private fun save(next: DomainRuleSet) {
        _state.value = next
        prefs?.edit {
            putStringSet("domains", next.blockedDomains)
            putStringSet("countries", next.blockedCountries)
        }
    }
}

/**
 * Local JSON export/import of app firewall rules, domain/country blocks, and whitelist exceptions.
 * Pure metadata only — no connection history or payloads.
 */
object RulesBackup {
    fun exportJson(context: Context): String {
        DomainRules.init(context)
        val appRules = context.rules()
        val domainSet = DomainRules.current()
        val settings = AppPrefs.get(context).settings.value
        val root = JSONObject()
        root.put("version", 1)
        root.put("exportedAt", System.currentTimeMillis())

        val rulesObj = JSONObject()
        for ((pkg, rule) in appRules.toSortedMap()) {
            rulesObj.put(pkg, rule.mask)
        }
        root.put("appRules", rulesObj)

        root.put("blockedDomains", JSONArray(domainSet.blockedDomains.sorted()))
        root.put("blockedCountries", JSONArray(domainSet.blockedCountries.sorted()))
        root.put("whitelistExceptions", JSONArray(settings.whitelistExceptions.sorted()))
        return root.toString(2)
    }

    data class ImportResult(val appRulesCount: Int, val domainRulesCount: Int, val countryRulesCount: Int)

    fun importJson(context: Context, raw: String): Result<ImportResult> = runCatching {
        val root = JSONObject(raw.trim())
        val appRulesObj = root.optJSONObject("appRules") ?: JSONObject()
        val pm = context.packageManager
        val changes = mutableMapOf<String, Rule>()
        val installs = mutableMapOf<String, Long>()
        val keys = appRulesObj.keys()
        while (keys.hasNext()) {
            val pkg = keys.next()
            val mask = appRulesObj.optInt(pkg, 0)
            if (mask !in 1..15) continue
            val info = runCatching { pm.getPackageInfo(pkg, 0) }.getOrNull() ?: continue
            val uid = info.applicationInfo?.uid ?: continue
            if (uid < 10000 || uid == android.os.Process.myUid()) continue
            changes[pkg] = Rule(uid, mask)
            installs[pkg] = info.firstInstallTime
        }
        // Clear old rules first so imported backup is authoritative
        context.getSharedPreferences("rules", Context.MODE_PRIVATE).edit { clear() }
        if (changes.isNotEmpty()) context.saveRules(changes, installs)

        val domains = mutableSetOf<String>()
        root.optJSONArray("blockedDomains")?.let { arr ->
            for (i in 0 until arr.length()) {
                val entry = arr.optString(i).trim()
                val parts = entry.split('|', limit = 2)
                if (parts.size == 2) DomainRuleSet.domainKey(parts[0], parts[1])?.let(domains::add)
            }
        }
        val countries = mutableSetOf<String>()
        root.optJSONArray("blockedCountries")?.let { arr ->
            for (i in 0 until arr.length()) {
                val entry = arr.optString(i).trim()
                val parts = entry.split('|', limit = 2)
                if (parts.size == 2) DomainRuleSet.countryKey(parts[0], parts[1])?.let(countries::add)
            }
        }
        DomainRules.replaceAll(context, DomainRuleSet(domains, countries))

        root.optJSONArray("whitelistExceptions")?.let { arr ->
            val wl = mutableSetOf<String>()
            for (i in 0 until arr.length()) {
                val pkg = arr.optString(i).trim()
                if (pkg.isNotEmpty()) wl.add(pkg)
            }
            AppPrefs.get(context).update { it.copy(whitelistExceptions = wl, activePreset = "custom", lockdownActive = false) }
        } ?: AppPrefs.get(context).update { it.copy(activePreset = "custom", lockdownActive = false) }

        for (name in listOf("rules_backup", "isolation_backup")) {
            context.getSharedPreferences(name, Context.MODE_PRIVATE).edit { clear() }
        }
        ImportResult(changes.size, domains.size, countries.size)
    }
}
