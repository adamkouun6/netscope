package uk.org.netscope

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.Build

data class RadioSnapshot(
    val transportLabel: String,
    val isWifi: Boolean,
    val isCellular: Boolean,
    val wifiRssiDbm: Int? = null,
    val wifiLinkMbps: Int? = null,
    val wifiFreqMhz: Int? = null,
    val downstreamEstKbps: Int? = null,
    val upstreamEstKbps: Int? = null
) {
    val bandLabel: String?
        get() = bandLabel(isEn = false)

    fun bandLabel(isEn: Boolean): String? = wifiFreqMhz?.let {
        val ghz = if (isEn) "GHz" else "ГГц"
        val mhz = if (isEn) "MHz" else "МГц"
        when {
            it in 2400..2500 -> "2.4 $ghz"
            it in 4900..5900 -> "5 $ghz"
            it >= 5925 -> "6 $ghz"
            else -> "$it $mhz"
        }
    }

    fun displayTransport(isEn: Boolean): String = when {
        isWifi -> "Wi-Fi"
        isCellular -> if (isEn) "Mobile network" else "Мобільна мережа"
        transportLabel == "Ethernet" -> "Ethernet"
        else -> if (isEn) "No active network" else "Немає активної мережі"
    }
}

object RadioDiagnostics {
    @Suppress("DEPRECATION")
    fun capture(context: Context): RadioSnapshot {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
        val isWifi = caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        val isCell = caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true
        val label = when {
            isWifi -> "Wi-Fi"
            isCell -> "Мобільна мережа"
            caps?.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) == true -> "Ethernet"
            else -> "Немає активної мережі"
        }

        var rssi: Int? = null
        var linkMbps: Int? = null
        var freqMhz: Int? = null
        if (isWifi) {
            val info: WifiInfo? = if (caps.transportInfo is WifiInfo) {
                caps.transportInfo as WifiInfo
            } else {
                runCatching {
                    context.applicationContext.getSystemService(WifiManager::class.java)?.connectionInfo
                }.getOrNull()
            }
            if (info != null) {
                if (info.rssi in -120..-1) rssi = info.rssi
                if (info.linkSpeed > 0) linkMbps = info.linkSpeed
                if (info.frequency > 0) freqMhz = info.frequency
            }
        }

        return RadioSnapshot(
            transportLabel = label,
            isWifi = isWifi,
            isCellular = isCell,
            wifiRssiDbm = rssi,
            wifiLinkMbps = linkMbps,
            wifiFreqMhz = freqMhz,
            downstreamEstKbps = caps?.linkDownstreamBandwidthKbps?.takeIf { it > 0 },
            upstreamEstKbps = caps?.linkUpstreamBandwidthKbps?.takeIf { it > 0 }
        )
    }

    // Compare measured internet download Mbps against the local Wi-Fi/Cellular radio link
    // to diagnose whether the bottleneck is local radio or ISP/router.
    fun verdict(radio: RadioSnapshot, downloadMbps: Double, isEn: Boolean = false): String {
        if (radio.isWifi) {
            val rssi = radio.wifiRssiDbm
            val link = radio.wifiLinkMbps
            val band = radio.bandLabel(isEn)
            if (rssi != null && rssi < -75) {
                return if (isEn)
                    "Bottleneck is your Wi-Fi signal ($rssi dBm${link?.let { ", link $it Mbps" } ?: ""}). Move closer to the router or switch to 5 GHz."
                else
                    "Вузьке місце у вашому Wi-Fi сигналі ($rssi dBm${link?.let { ", лінк $it Мбіт/с" } ?: ""}). Підійдіть ближче до роутера або перейдіть на 5 ГГц."
            }
            if (link != null && link > 0) {
                val effectiveWifiCap = link * 0.65
                if (downloadMbps >= effectiveWifiCap * 0.85 && link <= 150) {
                    return if (isEn)
                        "Speed hit your Wi-Fi link cap (link $link Mbps${band?.let { ", $it" } ?: ""}). Try 5 GHz or move closer to the router."
                    else
                        "Швидкість уперлася в канальний ліміт Wi-Fi (лінк $link Мбіт/с${band?.let { ", $it" } ?: ""}). Спробуйте 5 ГГц або ближче до роутера."
                }
                if (downloadMbps < effectiveWifiCap * 0.5 && (rssi == null || rssi >= -67)) {
                    return if (isEn)
                        "Wi-Fi link ($link Mbps${rssi?.let { ", $it dBm" } ?: ""}) · Try another server to compare. One test cannot confirm an ISP limit."
                    else
                        "З’єднання Wi-Fi ($link Мбіт/с${rssi?.let { ", $it dBm" } ?: ""}) · Порівняйте з іншим сервером. Одного виміру замало, щоб підтвердити обмеження з боку провайдера."
                }
                return if (isEn)
                    "Wi-Fi is stable ($link Mbps${band?.let { ", $it" } ?: ""}${rssi?.let { ", $it dBm" } ?: ""})."
                else
                    "Wi-Fi стабільний ($link Мбіт/с${band?.let { ", $it" } ?: ""}${rssi?.let { ", $it dBm" } ?: ""})."
            }
        }
        if (radio.isCellular) {
            return if (isEn)
                "Measured over mobile data. Speed depends on cell tower load and signal coverage."
            else
                "Вимірювання через мобільну мережу. Швидкість залежить від завантаження базової станції та покриття."
        }
        return if (isEn) "Active transport: ${radio.displayTransport(true)}." else "Активний транспорт: ${radio.transportLabel}."
    }
}
