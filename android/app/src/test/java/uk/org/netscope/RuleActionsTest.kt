package uk.org.netscope

import org.junit.Assert.assertEquals
import org.junit.Test

class RuleActionsTest {
    private val first = Rule(11, 1)
    private val second = Rule(12, 2)

    @Test fun undoPreservesUnrelatedAndSubsequentEdits() {
        val before = mapOf("a" to first, "b" to second)
        val after = mapOf("a" to Rule(11, 3), "b" to Rule(12, 3))
        val now = after + mapOf("b" to Rule(12, 4), "c" to Rule(13, 4))
        assertEquals(mapOf("a" to first), undoDelta(before, after, now))
    }

    @Test fun undoNewRuleAndReset() {
        val before = mapOf("a" to first)
        val after = mapOf("b" to second)
        assertEquals(before + ("b" to Rule(12, 0)), undoDelta(before, after, after))
    }

    @Test fun undoDoesNotTouchReplacedUid() {
        val after = mapOf("a" to first)
        assertEquals(emptyMap<String, Rule>(), undoDelta(emptyMap(), after, mapOf("a" to second)))
    }
}
