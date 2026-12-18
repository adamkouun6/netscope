package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class AdaptiveLayoutTest {
    @Test fun windowMatrixKeepsRoomForContent() {
        for (width in listOf(320, 360, 411, 600, 768, 840, 1024, 1280)) {
            for (font in listOf(1f, 1.15f, 1.3f, 1.5f, 2f)) {
                val layout = WindowLayout(width, 720, font)
                assertEquals(width >= 600, layout.rail)
                assertEquals(width >= 1200, layout.expanded)
                if (layout.split) assertTrue(layout.content >= 752)
                if (width <= 411) assertFalse(layout.dashboard || layout.split)
                if (width == 320) assertTrue(layout.stackApps(width))
            }
        }
    }

    @Test fun rotationAndSplitScreen() {
        assertFalse(WindowLayout(840, 300, 1f).rail)
        assertFalse(WindowLayout(1024, 380, 1f).split)
        assertTrue(WindowLayout(1024, 720, 1f).split)
        assertFalse(WindowLayout(840, 720, 2f).split)
        assertTrue(WindowLayout(360, 720, 1.3f).stackApps(360))
        assertFalse(WindowLayout(768, 900, 1.3f).stackApps(680))
    }

    @Test fun localizedLargeCounts() {
        assertEquals("148,9 тис.", compactCount(148920, false))
        assertEquals("148.9K", compactCount(148920, true))
        assertEquals("42", compactCount(42, true))
    }
}
