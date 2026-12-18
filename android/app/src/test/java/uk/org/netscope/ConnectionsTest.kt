package uk.org.netscope

import java.net.InetSocketAddress
import org.junit.Assert.*
import org.junit.Test

class ConnectionsTest {
    private val a = InetSocketAddress("10.0.0.1", 9000)
    private val b = InetSocketAddress("10.0.0.2", 443)
    private val ep = Endpoint(6, a, b)
    private val reverse = Endpoint(6, b, a)
    private val log = ConnectionLog()

    @Test fun interleavedClockReadingsDoNotResetCounters() {
        log.sent(ep,"A",Link.WIFI,1,true,40,1000,true)
        log.received(reverse,1,1500,1010)
        log.sent(ep,"A",Link.WIFI,1,true,40,1009,false)
        log.received(reverse,1,800,1008)
        assertEquals(Usage(2300,80),log.snapshot().single().usage)
        assertEquals(1010L,log.snapshot().single().time)
    }
    @Test fun oldSessionCannotCreditBlockedData() {
        log.sent(ep,"A",Link.WIFI,1,true,40,1000,true)
        log.sent(ep,"A",Link.WIFI,2,false,40,1020,true)
        log.received(reverse,1,1500,1030)
        assertEquals(Usage(),log.snapshot().single().usage)
        assertFalse(log.snapshot().single().allowed)
        log.clear()
        assertTrue(log.snapshot().isEmpty())
    }
    @Test fun denyWins() {
        for (mask in 0..7) for (link in Link.entries) {
            val rule = Rule(1,mask)
            assertFalse(rule.monitors(link) && rule.blocks(link))
            assertEquals(mask >= 4 && !Rule(1, mask and 3).blocks(link), rule.monitors(link))
        }
    }
    @Test fun bounded() {
        repeat(150) { log.sent(ep.copy(local = InetSocketAddress(a.address, it+1000)), "A", Link.WIFI,1,true,40,1000,true) }
        assertEquals(100,log.snapshot().size)
    }
}
