package uk.org.netscope

import java.net.InetSocketAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OwnerRulesTest {
    private val blocked = setOf("app.blocked")
    private val monitored = setOf("app.monitored")

    @Test fun unknownOwnerCannotSlipPastABlockedAppInAnyMode() {
        assertFalse(ownerPasses(null, blocked, monitored, wholeDevice = false))
        assertFalse(ownerPasses(null, blocked, monitored, wholeDevice = true))
    }

    @Test fun unknownOwnerPassesWhenNothingIsBlocked() {
        assertTrue(ownerPasses(null, emptySet(), monitored, wholeDevice = false))
        assertTrue(ownerPasses(null, emptySet(), emptySet(), wholeDevice = true))
    }

    @Test fun systemPrivateDnsPassesButNeverForABlockedApp() {
        for (whole in listOf(false, true)) {
            assertTrue(ownerPasses(null, blocked, monitored, whole, privateDns = true))
            assertFalse(ownerPasses("app.blocked", blocked, monitored, whole, privateDns = true))
        }
    }

    @Test fun knownAppsFollowTheirRules() {
        for (whole in listOf(false, true)) {
            assertFalse(ownerPasses("app.blocked", blocked, monitored, whole))
            assertTrue(ownerPasses("app.monitored", blocked, monitored, whole))
            assertEquals(whole, ownerPasses("app.other", blocked, monitored, whole))
        }
    }

    @Test fun openTcpConnectionKeepsItsOwnerWhenALaterLookupFails() {
        val tcp = Endpoint(6, InetSocketAddress("10.88.0.1", 40000), InetSocketAddress("192.0.2.1", 443))
        val udp = Endpoint(17, tcp.local, tcp.remote)
        val cache = OwnerCache()
        assertEquals("app", cache.resolve(tcp, true, 0) { "app" })
        assertEquals("app", cache.resolve(tcp, false, 31_000) { null })
        // A new connection or datagram on the same ports may belong to another app.
        assertNull(cache.resolve(tcp, true, 62_000) { null })
        assertEquals("app", cache.resolve(udp, false, 0) { "app" })
        assertNull(cache.resolve(udp, false, 31_000) { null })
    }
}
