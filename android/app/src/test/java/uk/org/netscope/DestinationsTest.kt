package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress

class DestinationsTest {
    private fun hello(host: String, ech: Boolean = false): ByteArray {
        fun size(n: Int) = byteArrayOf((n shr 8).toByte(),n.toByte())
        val name = byteArrayOf(0) + size(host.length) + host.toByteArray()
        val extension = size(0) + size(name.size+2) + size(name.size) + name +
            if (ech) size(0xfe0d) + size(0) else byteArrayOf()
        val body = byteArrayOf(3,3) + ByteArray(32) + byteArrayOf(0,0,2,19,1,1,0) + size(extension.size) + extension
        val record = byteArrayOf(22,3,1) + size(body.size+4) + byteArrayOf(1,0) + size(body.size) + body
        return ByteArray(40).apply { this[0]=0x45; this[32]=0x50 } + record
    }
    @Test fun visibleNameOnly() {
        val packet = hello("CDN.Example.org")
        assertEquals("cdn.example.org", visibleServerName(packet, packet.size))
        for (n in 0 until packet.size) assertNull(visibleServerName(packet, n))
        for (bad in listOf(hello("front.example",true), hello("a..b"), hello("1.2.3.4"), hello("bad/name.test"))) {
            assertNull(visibleServerName(bad,bad.size))
        }
    }
    @Test fun packagedDatabase() {
        val index = CountryIndex.load(File("src/main/assets/countries.bin").inputStream())
        assertEquals("US",index.country(InetAddress.getByName("8.8.8.8")))
        assertEquals("AU",index.country(InetAddress.getByName("1.1.1.1")))
        assertNotNull(index.country(InetAddress.getByName("2001:4860:4860::8888")))
        for (local in listOf("10.0.2.2","127.0.0.1","::1","fd00::1","192.168.1.1")) {
            assertNull(index.country(InetAddress.getByName(local)))
        }
    }
    @Test fun directions() {
        val one = Connection(0,"a","1.1.1.1",Link.WIFI,443,6,true,Usage(2,1),domain="a.example")
        val rows = listOf(one,one,one.copy(domain="b.example",usage=Usage(90,0)),
            one.copy(domain=null),one.copy(domain="b.example",allowed=false))
        assertEquals(Destination("a.example",2,6),topDestinations(rows,false){it.domain}.first())
        assertEquals(Destination("b.example",1,90),topDestinations(rows,true){it.domain}.first())
    }
    @Test fun windowDoesNotDependOnJournalCapacity() {
        val log = ConnectionLog()
        val src = InetSocketAddress("10.0.0.2",80)
        repeat(125) { i ->
            val ep = Endpoint(6,src,InetSocketAddress("10.0.0.1",100+i))
            log.sent(ep,"A",Link.WIFI,1,true,100,INTERVAL,true, "a.example")
            log.received(Endpoint(6,ep.remote,ep.local),1,20,INTERVAL+1)
            log.sent(ep,"B",Link.CELL,1,false,100,INTERVAL+2,true)
        }
        assertEquals(15000L,log.volumes(2*INTERVAL).getValue(Link.WIFI)[10])
        assertEquals(0L,log.volumes(INTERVAL).getValue(Link.CELL).sum())
        assertEquals(0L,log.volumes(13*INTERVAL).getValue(Link.WIFI).sum())
        log.clear()
        assertEquals(0L,log.volumes(INTERVAL).getValue(Link.WIFI).sum())
    }
}
