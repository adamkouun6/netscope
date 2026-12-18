package uk.org.netscope

import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class GeneratorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val assets = instrumentation.targetContext.assets
    private val input = ExplanationInput(setOf(Metric.IDLE_UPLOAD), Link.CELL, false)

    @Test fun allReviewedSequencesOnDevice() = runBlocking {
        WordGenerator(assets).use { model ->
            for (code in 1..63) {
                if (code and 15 == 0) continue
                val text = model.generate(code)
                assertTrue(text.length > 40)
                assertTrue(text.endsWith('.') && text.dropLast(1).split(". ").none { '.' in it })
                assertEquals(code and 16 == 0, text.any { it in 'а'..'я' })
            }
        }
    }

    @Test fun unavailableOrUnsuitableSystemModelUsesLocalGenerator() = runBlocking {
        val answer = explain(input, assets) { throw IllegalStateException("unavailable") }
        assertEquals(ExplanationSource.LOCAL, answer.source)
        assertTrue(answer.text.contains("резервні копії") && answer.text.contains("мобільну мережу"))
        assertEquals(answer, explain(input, assets) { "Wrong locale" })
    }

    @Test fun missingAssetsAndNoSystemModelShowHint() = runBlocking {
        val result = explain(input, instrumentation.context.assets) { null }
        assertEquals(ExplanationSource.BASIC, result.source)
        assertEquals(input.basic(), result.text)
    }

    @Test fun acceptedSystemResponseTakesPrecedence() = runBlocking {
        val answer = explain(input, assets) {
            "Програма могла виконати резервне копіювання. Перевірте розклад у налаштуваннях."
        }
        assertEquals(ExplanationSource.NANO, answer.source)
    }
}
