package uk.org.netscope

import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class ReportTest {
    @Test fun calendarDaysIncludeTodayAcrossYear() {
        val zone = ZoneId.of("Europe/Kyiv")
        val date = LocalDate.of(2026,1,2)
        assertEquals(LocalDate.of(2025,12,27).atStartOfDay(zone).toInstant().toEpochMilli(),
            Period.WEEK.start(date,zone))
        assertEquals(date.atStartOfDay(zone).toInstant().toEpochMilli(), Period.TODAY.start(date,zone))
    }

    @Test fun localMidnightSurvivesDaylightSaving() {
        val zone = ZoneId.of("Europe/Berlin")
        val date = LocalDate.of(2025,4,1)
        assertEquals(143L, (Period.TODAY.start(date,zone)-Period.WEEK.start(date,zone))/3600000)
    }

    private val apps = listOf(Program("A","a",1),Program("B","b",2),Program("C","c",1))
    private val totals = mapOf(1 to Traffic(Usage(15,2)), 2 to Traffic(cellular=Usage(3,20)),
        3 to Traffic(Usage(5,1),Usage(4,2)))

    @Test fun sharedOwnersAndSystemBytesOnlyCountOnce() {
        val top = ranking(apps, totals, Transport.BOTH)
        assertEquals(listOf(2,1), top.leaders.map { it.uid })
        assertEquals(12L, top.remaining)
    }

    @Test fun networkChangesLeadersAndRemainder() {
        assertEquals(listOf(apps[0]), ranking(apps, totals, Transport.WIFI).leaders)
        assertEquals(listOf(apps[1]), ranking(apps, totals, Transport.CELL).leaders)
        assertEquals(6L, ranking(apps, totals, Transport.CELL).remaining)
    }

    @Test fun emptyReport() = assertEquals(Ranking(emptyList(), 0), ranking(apps, emptyMap(), Transport.BOTH))
}
