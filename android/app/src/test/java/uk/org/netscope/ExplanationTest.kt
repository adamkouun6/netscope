package uk.org.netscope

import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Test

class ExplanationTest {
    @Test fun allApprovedExplanationsMatch() {
        val hashes = requireNotNull(javaClass.getResource("/explain_v1.sha256")).readText().lines()
        val order = listOf(Metric.UPLOAD, Metric.DOWNLOAD, Metric.FLOWS, Metric.IDLE_UPLOAD)
        for (code in 0..63) {
            if (code and 15 == 0) continue
            val metrics = order.filterIndexed { i, _ -> code and (1 shl i) != 0 }.toSet()
            val link = if (code and 32 != 0) Link.CELL else Link.WIFI
            val text = ExplanationInput(metrics, link, code and 16 != 0).detail()
            val hash = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).toHexString()
            assertEquals("case $code", hashes[code], hash)
        }
    }
}
