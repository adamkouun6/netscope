package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class CalculatorsAndSpeedTest {
    @Test
    fun ipv4SubnetCalculatorComputesStandardRanges() {
        val slash24 = Calculators.parseIpv4Subnet("192.168.1.42/24")!!
        assertEquals("192.168.1.0/24", slash24.cidr)
        assertEquals("192.168.1.0", slash24.network)
        assertEquals("192.168.1.255", slash24.broadcast)
        assertEquals("255.255.255.0", slash24.netmask)
        assertEquals("0.0.0.255", slash24.wildcard)
        assertEquals("192.168.1.1", slash24.firstHost)
        assertEquals("192.168.1.254", slash24.lastHost)
        assertEquals(254L, slash24.usableHosts)

        val slash32 = Calculators.parseIpv4Subnet("10.88.0.1/32")!!
        assertEquals(1L, slash32.usableHosts)
        assertEquals("10.88.0.1", slash32.firstHost)
        assertEquals("10.88.0.1", slash32.lastHost)

        assertNull(Calculators.parseIpv4Subnet("999.1.1.1/24"))
        assertNull(Calculators.parseIpv4Subnet("10.0.0.1/33"))
    }

    @Test
    fun macOfflineLookupNormalizesSeparators() {
        val (prefix, vendor) = Calculators.lookupMacOffline("d4-ca-6d-aa-bb-cc")!!
        assertEquals("D4:CA:6D", prefix)
        assertTrue(vendor!!.contains("MikroTik"))
    }

    @Test
    fun speedEngineGradesAndScoresAccurately() {
        assertEquals("A+", SpeedEngine.computeGrade(10.0, 12.0))
        assertEquals("A", SpeedEngine.computeGrade(10.0, 25.0))
        assertEquals("B", SpeedEngine.computeGrade(10.0, 50.0))
        assertEquals("F", SpeedEngine.computeGrade(10.0, 500.0))

        val high = SpeedEngine.computeScore(120.0, 50.0, 10.0, 2.0, 14.0)!!
        assertTrue("Expected high score, got $high", high >= 90)
    }

    @Test
    fun radioDiagnosticsIdentifiesWeakWifiVsIspBottleneck() {
        val weakWifi = RadioSnapshot("Wi-Fi", isWifi = true, isCellular = false, wifiRssiDbm = -82, wifiLinkMbps = 54, wifiFreqMhz = 2412)
        assertTrue(RadioDiagnostics.verdict(weakWifi, 18.0).contains("Wi-Fi сигналі"))

        val strongWifi = RadioSnapshot("Wi-Fi", isWifi = true, isCellular = false, wifiRssiDbm = -52, wifiLinkMbps = 866, wifiFreqMhz = 5180)
        assertTrue(RadioDiagnostics.verdict(strongWifi, 45.0).contains("провайдера"))
    }

    @Test
    fun speedCsvExportProducesValidHeaderAndRows() {
        val sample = SpeedMeasurement(
            timestamp = 1765800000000L,
            nodeId = "cloud",
            nodeName = "Internet, Cloudflare",
            mode = SpeedTestMode.QUICK,
            idleMs = 15.5,
            jitterMs = 2.1,
            downloadMbps = 130.12,
            uploadMbps = 94.75,
            loadedLatencyMs = 22.0,
            grade = "A",
            score = 92,
            bytesTransferred = 20_000_000L,
            radio = RadioSnapshot("Wi-Fi", true, false),
            radioVerdict = "ok"
        )
        val csv = SpeedEngine.exportCsv(listOf(sample))
        val lines = csv.trim().lines()
        assertEquals(2, lines.size)
        assertTrue(lines[0].startsWith("timestamp_ms,node_id,"))
        assertTrue(lines[1].contains("cloud,Internet  Cloudflare,QUICK,130.12,94.75"))
    }

    @Test
    fun worldGeoProjectsKnownAndUnknownCountriesSafely() {
        val ua = WorldGeo.pointFor("UA")
        assertTrue(ua.x in 0.5f..0.7f && ua.y in 0.15f..0.35f)
        val unknown = WorldGeo.pointFor("XX")
        assertEquals(0.5f, unknown.x, 0.001f)
    }
}
