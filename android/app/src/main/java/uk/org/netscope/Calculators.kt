package uk.org.netscope

import java.util.Locale

data class SubnetInfo(
    val cidr: String,
    val network: String,
    val broadcast: String,
    val netmask: String,
    val wildcard: String,
    val firstHost: String,
    val lastHost: String,
    val usableHosts: Long,
    val totalAddresses: Long = 0L,
    val ipClass: String = "",
    val scope: String = "",
    val decimal: Long = 0L,
    val hex: String = "",
    val binary: String = "",
    val ipv6Mapped: String = ""
)

data class PortRef(val port: Int, val protocol: String, val service: String, val note: String)

object Calculators {
    val commonPorts: List<PortRef> = listOf(
        PortRef(20, "TCP", "FTP Data", "Передача даних FTP"),
        PortRef(21, "TCP", "FTP Control", "Керування FTP-з’єднанням"),
        PortRef(22, "TCP", "SSH / SFTP", "Захищена оболонка та SFTP"),
        PortRef(23, "TCP", "Telnet", "Незахищений віддалений доступ"),
        PortRef(25, "TCP", "SMTP", "Відправка пошти"),
        PortRef(53, "UDP/TCP", "DNS", "Система доменних імен"),
        PortRef(80, "TCP", "HTTP", "Вебтрафік без шифрування"),
        PortRef(110, "TCP", "POP3", "Отримання пошти"),
        PortRef(123, "UDP", "NTP", "Синхронізація часу"),
        PortRef(143, "TCP", "IMAP", "Доступ до поштової скриньки"),
        PortRef(443, "TCP/UDP", "HTTPS / QUIC", "Захищений вебтрафік та HTTP/3"),
        PortRef(445, "TCP", "SMB", "Мережеві папки Windows"),
        PortRef(587, "TCP", "SMTP Submission", "Надсилання пошти з автентифікацією"),
        PortRef(853, "TCP/UDP", "DoT / DoQ", "Зашифрований DNS"),
        PortRef(993, "TCP", "IMAPS", "Захищений IMAP через TLS"),
        PortRef(1194, "UDP/TCP", "OpenVPN", "VPN-тунель"),
        PortRef(3306, "TCP", "MySQL", "База даних MySQL / MariaDB"),
        PortRef(3389, "TCP/UDP", "RDP", "Віддалений робочий стіл Windows"),
        PortRef(5432, "TCP", "PostgreSQL", "База даних PostgreSQL"),
        PortRef(6379, "TCP", "Redis", "Сховище ключ-значення Redis"),
        PortRef(8080, "TCP", "HTTP-Alt", "Альтернативний HTTP / проксі"),
        PortRef(8443, "TCP", "HTTPS-Alt", "Альтернативний HTTPS"),
        PortRef(25565, "TCP", "Minecraft", "Ігровий сервер Minecraft"),
        PortRef(51820, "UDP", "WireGuard", "Сучасний VPN-протокол")
    )

    private val offlineOui: Map<String, String> = mapOf(
        "00:0C:29" to "VMware, Inc.",
        "00:1A:2B" to "Ayecom Technology",
        "00:50:56" to "VMware, Inc.",
        "08:00:27" to "Oracle VirtualBox",
        "18:D6:C7" to "TP-Link Technologies",
        "28:CF:E9" to "Apple, Inc.",
        "3C:5A:B4" to "Google, Inc.",
        "44:D9:E7" to "Ubiquiti Networks",
        "50:C7:BF" to "TP-Link Technologies",
        "60:A4:4C" to "ASUSTek Computer",
        "70:85:C2" to "ASRock Incorporation",
        "84:3A:4B" to "Intel Corporate",
        "A4:83:E7" to "Apple, Inc.",
        "B8:27:EB" to "Raspberry Pi Foundation",
        "C8:3A:35" to "Tenda Technology",
        "D4:CA:6D" to "Routerboard.com (MikroTik)",
        "DC:A6:32" to "Raspberry Pi Trading",
        "E4:8D:8C" to "Routerboard.com (MikroTik)",
        "F0:9F:C2" to "Ubiquiti Networks",
        "FC:EC:DA" to "Ubiquiti Networks"
    )

    fun parseIpv4Subnet(input: String): SubnetInfo? {
        val parts = input.trim().split('/')
        if (parts.size != 2) return null
        val octets = parts[0].split('.')
        if (octets.size != 4) return null
        val prefix = parts[1].toIntOrNull() ?: return null
        if (prefix !in 0..32) return null

        var ip = 0L
        for (o in octets) {
            val v = o.toIntOrNull() ?: return null
            if (v !in 0..255) return null
            ip = (ip shl 8) or v.toLong()
        }

        val mask = if (prefix == 0) 0L else (0xFFFFFFFFL shl (32 - prefix)) and 0xFFFFFFFFL
        val wildcard = mask xor 0xFFFFFFFFL
        val network = ip and mask
        val broadcast = network or wildcard
        val usable = when {
            prefix == 32 -> 1L
            prefix == 31 -> 2L
            else -> ((1L shl (32 - prefix)) - 2L).coerceAtLeast(0L)
        }
        val firstHost = if (prefix >= 31) network else network + 1L
        val lastHost = if (prefix >= 31) broadcast else broadcast - 1L

        fun fmt(v: Long) = "${(v shr 24) and 255}.${(v shr 16) and 255}.${(v shr 8) and 255}.${v and 255}"
        val o1 = ((ip shr 24) and 255).toInt()
        val o2 = ((ip shr 16) and 255).toInt()
        val o3 = ((ip shr 8) and 255).toInt()
        val o4 = (ip and 255).toInt()
        val ipClass = when {
            o1 < 128 -> "A"
            o1 < 192 -> "B"
            o1 < 224 -> "C"
            o1 < 240 -> "D (Multicast)"
            else -> "E (Зарезервовано)"
        }
        val scope = when {
            o1 == 10 || (o1 == 172 && o2 in 16..31) || (o1 == 192 && o2 == 168) -> "Приватна (RFC 1918)"
            o1 == 127 -> "Loopback (Локальна)"
            o1 == 100 && o2 in 64..127 -> "CGNAT (RFC 6598)"
            o1 >= 224 -> "Multicast / Зарезервована"
            else -> "Публічна (Глобальна)"
        }
        val total = 1L shl (32 - prefix)
        val hex = "0x" + ip.toString(16).uppercase(Locale.ROOT).padStart(8, '0')
        val binary = listOf(o1, o2, o3, o4).joinToString(".") { it.toString(2).padStart(8, '0') }
        val ipv6Mapped = "::ffff:${((o1 shl 8) or o2).toString(16)}:${((o3 shl 8) or o4).toString(16)}"
        return SubnetInfo(
            cidr = "${fmt(network)}/$prefix",
            network = fmt(network),
            broadcast = fmt(broadcast),
            netmask = fmt(mask),
            wildcard = fmt(wildcard),
            firstHost = fmt(firstHost),
            lastHost = fmt(lastHost),
            usableHosts = usable,
            totalAddresses = total,
            ipClass = ipClass,
            scope = scope,
            decimal = ip,
            hex = hex,
            binary = binary,
            ipv6Mapped = ipv6Mapped
        )
    }

    fun lookupMacOffline(rawMac: String): Pair<String, String?>? {
        val hex = rawMac.uppercase(Locale.ROOT).filter { it in '0'..'9' || it in 'A'..'F' }
        if (hex.length < 6) return null
        val prefix = "${hex.substring(0, 2)}:${hex.substring(2, 4)}:${hex.substring(4, 6)}"
        return prefix to offlineOui[prefix]
    }
}
