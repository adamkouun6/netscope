package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class RulesTest {
    @Test fun combinations() {
        for (mask in 0..3) {
            val rule = Rule(10001, mask)
            assertEquals(mask in listOf(1,3), rule.blocks(Link.WIFI))
            assertEquals(mask >= 2, rule.blocks(Link.CELL))
            assertEquals(mask == 3, rule.blocks(Link.OTHER))
        }
    }
    @Test fun shortOrFragmented() {
        val p = ByteArray(24)
        p[0] = 0x45
        p[9] = 6
        assertNull(endpoint(p, 23))
        p[7] = 1
        assertNull(endpoint(p, 24))
    }
    @Test fun v4Tcp() {
        val p = ByteArray(40)
        p[0] = 0x45
        p[9] = 6
        p[16] = 10
        p[19] = 3
        p[22] = 1
        p[23] = 187.toByte()
        val target = endpoint(p,p.size)!!.remote
        assertEquals(443, target.port)
        assertEquals("10.0.0.3", target.address.hostAddress)
    }
    @Test fun v6Udp() {
        val p = ByteArray(48)
        p[0] = 0x60
        p[6] = 17
        p[43] = 53
        assertEquals(53, endpoint(p, p.size)!!.remote.port)
    }
}
