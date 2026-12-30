package app.capgo.nativeloader

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.Rect
import android.os.Build
import android.view.Surface
import app.capgo.nativesurface.core.NativeSurfaceConfig
import app.capgo.nativesurface.core.NativeSurfaceProducer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Mode A GPU-to-Canvas producer (`producer: "native-loader"`) rendering 60fps native
 * animated loaders with full stacked RGB+Alpha transparency onto the MediaCodec Surface.
 */
class NativeLoaderSurfaceProducer : NativeSurfaceProducer {
    override val producerType: String = "native-loader"

    private val stateLock = Any()
    private val running = AtomicBoolean(false)
    private var renderThread: Thread? = null
    private var state = NativeLoaderSurfaceState()
    private var elapsedTime = 0.0

    // ColorMatrix operates on straight components. Force opaque output before compositing.
    private val rgbPaint: Paint by lazy {
        Paint().apply {
            colorFilter = ColorMatrixColorFilter(
                ColorMatrix(
                    floatArrayOf(
                        1f, 0f, 0f, 0f, 0f,
                        0f, 1f, 0f, 0f, 0f,
                        0f, 0f, 1f, 0f, 0f,
                        0f, 0f, 0f, 0f, 255f,
                    ),
                ),
            )
        }
    }

    private val alphaPaint: Paint by lazy {
        Paint().apply {
            colorFilter = ColorMatrixColorFilter(
                ColorMatrix(
                    floatArrayOf(
                        0f, 0f, 0f, 1f, 0f,
                        0f, 0f, 0f, 1f, 0f,
                        0f, 0f, 0f, 1f, 0f,
                        0f, 0f, 0f, 0f, 255f,
                    ),
                ),
            )
        }
    }

    override fun start(config: NativeSurfaceConfig, inputSurface: Surface, onFrameSubmitted: () -> Unit) {
        stop()
        synchronized(stateLock) {
            state = NativeLoaderSurfaceState.fromOptions(config.options)
            elapsedTime = 0.0
        }
        running.set(true)
        val frameIntervalNs = 1_000_000_000L / config.fps.coerceIn(1, 120)

        renderThread = Thread({
            val renderer = NativeLoaderSurfaceRenderer()
            val width = config.alignedWidth
            val height = config.alignedHeight
            var offscreenBitmap: Bitmap? = null
            var offscreenCanvas: Canvas? = null
            if (config.stackedAlpha) {
                offscreenBitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                offscreenCanvas = Canvas(offscreenBitmap)
            }

            var lastNs = System.nanoTime()
            var deadline = lastNs

            try {
                while (running.get() && inputSurface.isValid) {
                    val remaining = deadline - System.nanoTime()
                    if (remaining > 0L) {
                        try {
                            Thread.sleep(remaining / 1_000_000L, (remaining % 1_000_000L).toInt())
                        } catch (_: InterruptedException) {
                            break
                        }
                    }
                    if (!running.get()) break

                    val nowNs = System.nanoTime()
                    val deltaSec = ((nowNs - lastNs) / 1_000_000_000.0).coerceIn(0.0, 0.1)
                    lastNs = nowNs
                    deadline += frameIntervalNs
                    if (deadline <= nowNs) deadline = nowNs + frameIntervalNs

                    val (snapshot, currentTime) = synchronized(stateLock) {
                        if (state.isPlaying) {
                            elapsedTime += deltaSec * state.speed
                        }
                        state.copy() to elapsedTime
                    }

                    val surfaceCanvas = try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            inputSurface.lockHardwareCanvas()
                        } else {
                            inputSurface.lockCanvas(null)
                        }
                    } catch (_: Throwable) {
                        break
                    }

                    try {
                        if (config.stackedAlpha && offscreenBitmap != null && offscreenCanvas != null) {
                            offscreenCanvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
                            renderer.render(
                                canvas = offscreenCanvas,
                                width = width.toFloat(),
                                height = height.toFloat(),
                                time = currentTime,
                                state = snapshot,
                            )
                            surfaceCanvas.drawColor(Color.BLACK)
                            surfaceCanvas.drawBitmap(offscreenBitmap, 0f, 0f, rgbPaint)
                            val src = Rect(0, 0, width, height)
                            val dst = Rect(0, height, width, height * 2)
                            surfaceCanvas.drawBitmap(offscreenBitmap, src, dst, alphaPaint)
                        } else {
                            surfaceCanvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
                            renderer.render(
                                canvas = surfaceCanvas,
                                width = width.toFloat(),
                                height = height.toFloat(),
                                time = currentTime,
                                state = snapshot,
                            )
                        }
                    } finally {
                        try {
                            inputSurface.unlockCanvasAndPost(surfaceCanvas)
                            onFrameSubmitted()
                        } catch (_: Throwable) {
                            // Surface released during teardown
                        }
                    }
                }
            } finally {
                offscreenBitmap?.recycle()
            }
        }, "CapgoNativeLoader-Surface").apply {
            isDaemon = true
            start()
        }
    }

    override fun stop() {
        running.set(false)
        try {
            renderThread?.interrupt()
            renderThread?.join(400)
        } catch (_: Throwable) {
            // Ignore shutdown interruption
        }
        renderThread = null
    }

    override fun handleCommand(command: String, payload: Map<String, String>): Map<String, Any>? {
        return synchronized(stateLock) {
            when (command) {
                "setStyle" -> {
                    state.apply(payload)
                    mapOf("ok" to true, "style" to state.style.id)
                }
                "setProgress" -> {
                    state.applyProgress(payload["progress"])
                    val progress = state.progress
                    if (progress != null) {
                        mapOf("ok" to true, "progress" to progress, "indeterminate" to false)
                    } else {
                        mapOf("ok" to true, "indeterminate" to true)
                    }
                }
                "setText", "setMessage" -> {
                    state.text = payload["text"] ?: payload["message"] ?: ""
                    mapOf("ok" to true, "text" to state.text)
                }
                "setAccentColor", "setColor" -> {
                    state.apply(payload)
                    mapOf("ok" to true)
                }
                "setSpeed" -> {
                    payload["speed"]?.toDoubleOrNull()?.let { state.speed = it.coerceIn(0.1, 8.0) }
                    mapOf("ok" to true, "speed" to state.speed)
                }
                "update" -> {
                    state.apply(payload)
                    mapOf("ok" to true, "style" to state.style.id)
                }
                "play" -> {
                    state.isPlaying = true
                    mapOf("ok" to true, "playing" to true)
                }
                "pause" -> {
                    state.isPlaying = false
                    mapOf("ok" to true, "playing" to false)
                }
                "redraw", "refresh" -> mapOf("ok" to true)
                else -> null
            }
        }
    }
}
