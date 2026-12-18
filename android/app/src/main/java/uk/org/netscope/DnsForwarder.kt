package uk.org.netscope

import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.concurrent.Semaphore

/** Serialises every write into the TUN: the native stack, DNS answers and TCP resets share one fd. */
internal class TunWriter(fd: java.io.FileDescriptor) {
    private val channel: FileChannel = FileOutputStream(fd).channel

    @Synchronized fun write(buffer: ByteBuffer): Int = channel.write(buffer)

    fun write(bytes: ByteArray) {
        runCatching { write(ByteBuffer.wrap(bytes)) } // a closed tunnel just drops late answers
    }
}

/**
 * Resolver behind the virtual DNS address (10.88.0.2 / fd88::2). Queries that are not blocked are
 * sent over plain UDP to the DNS servers of the underlying network. NetScope itself is outside the
 * VPN, so its sockets use that network directly. Answers are written back into the TUN as if they
 * came from the virtual address.
 */
internal class DnsForwarder(
    private val cm: ConnectivityManager,
    private val tun: TunWriter,
    private val cache: DnsCache,
    private val scope: CoroutineScope
) {
    private val permits = Semaphore(128)

    fun forward(packet: ByteArray, q: DnsPacket.Query) {
        if (!permits.tryAcquire()) {
            tun.write(DnsPacket.servfail(packet, q))
            return
        }
        scope.launch(Dispatchers.IO) {
            try {
                val answer = resolve(DnsPacket.clampEdns(DnsPacket.payload(packet, q)), q)
                // Answers larger than the TUN MTU are still delivered whole: the kernel accepts oversized
                // packets written into a TUN (MTU limits only what it sends out). Only a UDP datagram that
                // cannot exist at all (> 65 kB) is answered with TC.
                val reply = when {
                    answer == null -> DnsPacket.servfail(packet, q)
                    answer.size + 48 > 65_000 -> DnsPacket.truncated(packet, q)
                    else -> DnsPacket.udpReply(packet, q.ipHeader, answer)
                }
                tun.write(reply)
                if (answer != null) cache.ingestUdpResponse(reply, reply.size, System.currentTimeMillis())
            } finally {
                permits.release()
            }
        }
    }

    private fun upstream(): Pair<Network, List<InetAddress>>? {
        val net = cm.activeNetwork ?: return null
        val servers = cm.getLinkProperties(net)?.dnsServers.orEmpty()
            .filterNot { it.hostAddress == DnsPacket.VIRTUAL_DNS_V4_TEXT || it.hostAddress?.startsWith("fd88:") == true }
        return if (servers.isEmpty()) null else net to servers
    }

    private fun resolve(query: ByteArray, q: DnsPacket.Query): ByteArray? {
        val (net, servers) = upstream() ?: return null
        for (server in servers.take(3)) {
            val answer = runCatching {
                DatagramSocket().use { socket ->
                    net.bindSocket(socket)
                    socket.soTimeout = 2500
                    socket.send(DatagramPacket(query, query.size, server, 53))
                    val buf = ByteArray(4096)
                    val deadline = System.nanoTime() + 2_500_000_000L
                    while (System.nanoTime() < deadline) {
                        val pkt = DatagramPacket(buf, buf.size)
                        socket.receive(pkt)
                        // Ignore anything that is not the answer to this exact query (spoofing, stray packets).
                        if (pkt.address == server && DnsPacket.isAnswerTo(buf, pkt.length, q)) return@use buf.copyOf(pkt.length)
                    }
                    null
                }
            }.getOrNull()
            if (answer != null) {
                // Truncated by the upstream (TC): repeat over TCP so the app never has to (TCP to the
                // virtual resolver is refused on purpose, for Android's Private DNS fallback).
                if (DnsPacket.isTruncated(answer)) return resolveTcp(net, server, query, q) ?: answer
                return answer
            }
        }
        return null
    }

    private fun resolveTcp(net: Network, server: InetAddress, query: ByteArray, q: DnsPacket.Query): ByteArray? = runCatching {
        java.net.Socket().use { socket ->
            net.bindSocket(socket)
            socket.soTimeout = 3000
            socket.connect(java.net.InetSocketAddress(server, 53), 3000)
            val out = socket.getOutputStream()
            out.write(byteArrayOf((query.size ushr 8).toByte(), query.size.toByte()) + query)
            out.flush()
            val input = java.io.DataInputStream(socket.getInputStream())
            val len = input.readUnsignedShort()
            val buf = ByteArray(len)
            input.readFully(buf)
            buf.takeIf { DnsPacket.isAnswerTo(it, it.size, q) }
        }
    }.getOrNull()
}
