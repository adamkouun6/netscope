package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test
import java.net.InetSocketAddress

class FirewallFeaturesTest {
    @Test fun screenOffBitBlocksOnlyWhenScreenOff() {
        val rule = Rule(10042, 8 or 4) // monitor + block when screen off
        assertFalse(rule.blocks(Link.WIFI, screenOff = false))
        assertTrue(rule.monitors(Link.WIFI, screenOff = false))
        assertTrue(rule.blocks(Link.WIFI, screenOff = true))
        assertFalse(rule.monitors(Link.WIFI, screenOff = true))
        assertTrue(rule.blocks(Link.CELL, screenOff = true))
        assertTrue(rule.blocks(Link.OTHER, screenOff = true))
    }

    @Test fun domainAndCountryRuleMatching() {
        val set = DomainRuleSet(
            blockedDomains = setOf("*|facebook.com", "com.game.app|ads.tracker.net"),
            blockedCountries = setOf("*|RU", "com.game.app|CN")
        )
        assertTrue(set.matches("com.any", "facebook.com", null))
        assertTrue(set.matches("com.any", "graph.facebook.com", null))
        assertTrue(set.matches("com.any", "A.B.FACEBOOK.COM.", null))
        assertFalse(set.matches("com.any", "notfacebook.com", null))

        assertTrue(set.matches("com.game.app", "ads.tracker.net", null))
        assertTrue(set.matches("com.game.app", "eu.ads.tracker.net", null))
        assertFalse(set.matches("com.other.app", "ads.tracker.net", null))

        assertTrue(set.matches("com.any", null, "ru"))
        assertTrue(set.matches("com.game.app", null, "CN"))
        assertFalse(set.matches("com.other.app", null, "CN"))
        assertFalse(set.matches("com.any", "example.org", "UA"))
    }

    @Test fun dnsQueryExtractionFromUdpPacket() {
        // Minimal IPv4 (20B) + UDP (8B) + DNS Query (12B header + QNAME "graph.facebook.com" + QTYPE/QCLASS)
        val qname = byteArrayOf(
            5, 'g'.code.toByte(), 'r'.code.toByte(), 'a'.code.toByte(), 'p'.code.toByte(), 'h'.code.toByte(),
            8, 'f'.code.toByte(), 'a'.code.toByte(), 'c'.code.toByte(), 'e'.code.toByte(), 'b'.code.toByte(), 'o'.code.toByte(), 'o'.code.toByte(), 'k'.code.toByte(),
            3, 'c'.code.toByte(), 'o'.code.toByte(), 'm'.code.toByte(),
            0, 0, 1, 0, 1
        )
        val pkt = ByteArray(20 + 8 + 12 + qname.size)
        pkt[0] = 0x45 // IPv4, IHL=5
        pkt[9] = 17   // UDP
        pkt[28 + 2] = 0x01 // QR=0, RD=1
        pkt[28 + 5] = 1    // QDCOUNT=1
        System.arraycopy(qname, 0, pkt, 40, qname.size)

        val cache = DnsCache()
        assertEquals("graph.facebook.com", cache.extractQueryDomain(pkt, pkt.size))

        // Flip QR=1 (response) -> must return null
        pkt[28 + 2] = 0x81.toByte()
        assertNull(cache.extractQueryDomain(pkt, pkt.size))
    }

    @Test fun blockedFlowsCanBeEnrichedWithDomain() {
        val log = ConnectionLog()
        val ep = Endpoint(17, InetSocketAddress("10.88.0.1", 51234), InetSocketAddress("8.8.8.8", 53))
        val entry = log.sent(ep, "com.blocked.app", Link.WIFI, 1L, allowed = false, bytes = 64, now = 1000L, newTcp = false)
        log.enrich(ep, entry, "telemetry.example.com", "DNS", "US")
        val row = log.snapshot().single()
        assertFalse(row.allowed)
        assertEquals("telemetry.example.com", row.domain)
        assertEquals("DNS", row.domainSource)
        assertEquals("US", row.country)
    }

    @Test fun localizedBytesAndRadioVerdict() {
        assertEquals("6 GB", bytes(6_000_000_000L, isEn = true))
        assertEquals("6 ГБ", bytes(6_000_000_000L, isEn = false))
        assertEquals("0 B", bytes(0L, isEn = true))
        val radio = RadioSnapshot("Wi-Fi", isWifi = true, isCellular = false, wifiRssiDbm = -82, wifiLinkMbps = 72, wifiFreqMhz = 2437)
        assertTrue(RadioDiagnostics.verdict(radio, 12.0, isEn = true).contains("Wi-Fi signal"))
        assertTrue(RadioDiagnostics.verdict(radio, 12.0, isEn = false).contains("Wi-Fi сигналі"))
    }

    @Test fun appClassifierAssignsSmartFolders() {
        assertEquals(AppFolder.COMMS, AppClassifier.classify(Program("Telegram", "org.telegram.messenger", 10100)))
        assertEquals(AppFolder.PHOTO_MEDIA, AppClassifier.classify(Program("Camera", "com.sec.android.app.camera", 10101, isSystem = true)))
        assertEquals(AppFolder.BROWSERS, AppClassifier.classify(Program("Chrome", "com.android.chrome", 10102, isSystem = true)))
        assertEquals(AppFolder.FINANCE_GOV, AppClassifier.classify(Program("Diia", "ua.gov.diia.app", 10103)))
        assertEquals(AppFolder.GAMES, AppClassifier.classify(Program("Chess", "com.chess", 10104)))
        assertEquals(AppFolder.TOOLS, AppClassifier.classify(Program("Authenticator", "com.google.android.apps.authenticator2", 10105)))
        assertEquals(AppFolder.SYSTEM, AppClassifier.classify(Program("System UI", "com.android.settings", 10106, isSystem = true)))
        assertTrue(AppClassifier.matchesFolder(Program("Camera", "com.sec.android.app.camera", 10101, isSystem = true), AppFolder.SYSTEM, emptyMap()))
    }
}
