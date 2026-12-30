package app.capgo.nativeloader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NativeLoaderSurfaceUnitTest {
    @Test
    fun resolvesStylesAndDefaultsToSpinner() {
        assertEquals(NativeLoaderSurfaceStyle.SPINNER, NativeLoaderSurfaceStyle.resolve(null))
        assertEquals(NativeLoaderSurfaceStyle.SPINNER, NativeLoaderSurfaceStyle.resolve("unknown"))
        assertEquals(NativeLoaderSurfaceStyle.RING, NativeLoaderSurfaceStyle.resolve("ring"))
        assertEquals(NativeLoaderSurfaceStyle.PULSE, NativeLoaderSurfaceStyle.resolve("pulse"))
        assertEquals(NativeLoaderSurfaceStyle.DOTS, NativeLoaderSurfaceStyle.resolve("dots"))
        assertEquals(NativeLoaderSurfaceStyle.BARS, NativeLoaderSurfaceStyle.resolve("bars"))
    }

    @Test
    fun handlesProducerCommands() {
        val producer = NativeLoaderSurfaceProducer()
        assertEquals("native-loader", producer.producerType)

        val styleRes = producer.handleCommand("setStyle", mapOf("style" to "dots", "text" to "Loading"))
        assertEquals(true, styleRes?.get("ok"))
        assertEquals("dots", styleRes?.get("style"))

        val progressRes = producer.handleCommand("setProgress", mapOf("progress" to "0.5"))
        assertEquals(true, progressRes?.get("ok"))
        assertEquals(0.5, progressRes?.get("progress") as Double, 0.0001)
        assertEquals(false, progressRes["indeterminate"])

        val clearRes = producer.handleCommand("setProgress", mapOf("progress" to ""))
        assertEquals(true, clearRes?.get("ok"))
        assertEquals(true, clearRes?.get("indeterminate"))

        val unknownRes = producer.handleCommand("nonexistent", emptyMap())
        assertNull(unknownRes)
    }

    @Test
    fun ignoresNaNSpeedAndClampsInfinity() {
        val producer = NativeLoaderSurfaceProducer()
        producer.handleCommand("setSpeed", mapOf("speed" to "2"))
        producer.handleCommand("update", mapOf("speed" to "NaN"))
        fun speed(value: String) = producer.handleCommand("setSpeed", mapOf("speed" to value))?.get("speed")
        assertEquals(2.0, speed("NaN"))
        assertEquals(8.0, speed("Infinity"))
        assertEquals(0.1, speed("-Infinity"))
    }

    @Test
    fun exposesNativeViewProviderType() {
        val provider = NativeLoaderViewProvider()
        assertEquals("native-loader-view", provider.viewType)
    }
}
