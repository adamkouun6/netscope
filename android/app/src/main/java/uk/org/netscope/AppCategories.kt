package uk.org.netscope

import android.content.pm.ApplicationInfo

enum class AppFolder(val labelUk: String, val labelEn: String) {
    ALL("Усі", "All"),
    RULES("Правила", "Rules"),
    COMMS("Зв’язок", "Comms"),
    PHOTO_MEDIA("Фото і медіа", "Photo & Media"),
    BROWSERS("Браузери", "Browsers"),
    FINANCE_GOV("Фінанси і держ.", "Finance & Gov"),
    GAMES("Ігри", "Games"),
    TOOLS("Інструменти", "Tools"),
    SYSTEM("Системні", "System"),
    OTHER("Інші", "Other");

    fun title(isEn: Boolean): String = if (isEn) labelEn else labelUk
}

object AppClassifier {
    private val browserHints = listOf(
        "chrome", "firefox", "fenix", "opera", "brave", "vivaldi", "duckduckgo",
        "sbrowser", "emmx", "browser", "torbrowser", "kiwi", "yandex.browser"
    )
    private val financeGovHints = listOf(
        "ftband.mono", "privat24", "privatbank", "diia", "oschad", "pumb",
        "sensebank", "abank", "revolut", "paypal", "wise", "wallet", "bank",
        "binance", "trust.wallet", "metamask", "ukrsib", "raiffeisen", "novaposhta"
    )
    private val commsHints = listOf(
        "telegram", "whatsapp", "viber", "signal", "securesms", "discord",
        "messenger", "orca", "skype", "slack", "teams", "zoom", "gmail",
        "mail", "messaging", "dialer", "contacts", "instagram", "facebook",
        "twitter", "reddit", "threads", "snapchat", "linkedin", "meet"
    )
    private val photoMediaHints = listOf(
        "camera", "gallery", "photos", "youtube", "spotify", "music", "vlc",
        "tiktok", "musically", "netflix", "twitch", "megogo", "kinopoisk",
        "lightroom", "snapseed", "vsco", "capcut", "inshot", "soundcloud",
        "podcasts", "player", "video", "audio", "recorder", "radio", "shazam"
    )
    private val gameHints = listOf(
        "play.games", "steam", "roblox", "minecraft", "pubg", "brawl",
        "supercell", "mojang", "activision", "ea.gp", "ubisoft", "riotgames",
        "mihoyo", "hoyoverse", "epicgames", "chess", "solitaire", "game"
    )
    private val toolHints = listOf(
        "maps", "waze", "uber", "bolt", "uklon", "calendar", "notes", "keep",
        "docs", "sheets", "drive", "dropbox", "onedrive", "files", "filemanager",
        "calculator", "clock", "weather", "translate", "vpn", "wireguard",
        "authenticator", "bitwarden", "keepass", "1password", "termux", "github",
        "notion", "obsidian", "trello", "jira", "scanner", "pdf", "office"
    )

    fun classify(app: Program): AppFolder {
        val hay = "${app.pkg.lowercase()} ${app.name.lowercase()}"
        if (browserHints.any { it in hay }) return AppFolder.BROWSERS
        if (financeGovHints.any { it in hay }) return AppFolder.FINANCE_GOV
        if (app.category == ApplicationInfo.CATEGORY_GAME || gameHints.any { it in hay }) return AppFolder.GAMES
        if (app.category == ApplicationInfo.CATEGORY_SOCIAL || commsHints.any { it in hay }) return AppFolder.COMMS
        if (app.category == ApplicationInfo.CATEGORY_IMAGE ||
            app.category == ApplicationInfo.CATEGORY_VIDEO ||
            app.category == ApplicationInfo.CATEGORY_AUDIO ||
            photoMediaHints.any { it in hay }
        ) return AppFolder.PHOTO_MEDIA
        if (app.category == ApplicationInfo.CATEGORY_PRODUCTIVITY ||
            app.category == ApplicationInfo.CATEGORY_MAPS ||
            app.category == ApplicationInfo.CATEGORY_NEWS ||
            toolHints.any { it in hay }
        ) return AppFolder.TOOLS
        if (app.isSystem) return AppFolder.SYSTEM
        return AppFolder.OTHER
    }

    fun matchesFolder(app: Program, folder: AppFolder, savedRules: Map<String, Rule>): Boolean = when (folder) {
        AppFolder.ALL -> true
        AppFolder.RULES -> app.pkg in savedRules
        AppFolder.SYSTEM -> app.isSystem
        else -> classify(app) == folder
    }
}
