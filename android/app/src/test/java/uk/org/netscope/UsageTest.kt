package uk.org.netscope

import org.junit.Assert.assertEquals
import org.junit.Test

class UsageTest {
    @Test fun keepsNetworksAndDirectionsSeparate() {
        val result = Traffic(wifi = Usage(10, 20)) + Traffic(cellular = Usage(5, 10))
        assertEquals(30L, result.wifi.total)
        assertEquals(15L, result.cellular.total)
        assertEquals(Usage(15, 30), result.all)
    }
    @Test fun supportsLargeTransfers() {
        assertEquals("6 ГБ", bytes((Usage(4_000_000_000, 2_000_000_000)).total))
    }
    @Test fun emptyIsZero() = assertEquals("0 Б", bytes(Traffic().all.total))
}
