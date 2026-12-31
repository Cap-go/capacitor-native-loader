package app.capgo.nativeloader

import android.content.Context
import android.graphics.Canvas
import android.os.SystemClock
import android.view.View
import app.capgo.nativesurface.core.NativeViewProvider

/**
 * Real Android View used by Mode B (`viewType: "native-loader-view"`) for embedding
 * smooth native animated loaders inside same-layer/overlay/underlay containers.
 */
class NativeLoaderEmbeddedView(
    context: Context,
    options: Map<String, String>,
) : View(context) {
    private val renderer = NativeLoaderSurfaceRenderer()
    private val state = NativeLoaderSurfaceState.fromOptions(options)
    private var elapsedTime = 0.0
    private var lastFrameMs = 0L
    private var animating = false

    private val frameTick = object : Runnable {
        override fun run() {
            if (!animating) return
            val now = SystemClock.uptimeMillis()
            if (lastFrameMs > 0L) {
                val deltaSec = ((now - lastFrameMs) / 1000.0).coerceIn(0.0, 0.1)
                if (state.isPlaying) {
                    elapsedTime += deltaSec * state.speed
                }
            }
            lastFrameMs = now
            invalidate()
            postOnAnimation(this)
        }
    }

    init {
        setWillNotDraw(false)
        isClickable = false
        isFocusable = false
    }

    fun applyOptions(options: Map<String, String>) {
        state.apply(options)
        invalidate()
    }

    fun startAnimating() {
        if (animating) return
        animating = true
        lastFrameMs = SystemClock.uptimeMillis()
        postOnAnimation(frameTick)
    }

    fun stopAnimating() {
        animating = false
        removeCallbacks(frameTick)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        startAnimating()
    }

    override fun onDetachedFromWindow() {
        stopAnimating()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val density = resources.displayMetrics.density
        val checkpoint = canvas.save()
        try {
            canvas.scale(density, density)
            renderer.render(canvas, width / density, height / density, elapsedTime, state)
        } finally {
            canvas.restoreToCount(checkpoint)
        }
    }
}

/**
 * Mode B `NativeViewProvider` (`viewType = "native-loader-view"`).
 */
class NativeLoaderViewProvider : NativeViewProvider {
    override val viewType: String = "native-loader-view"

    override fun createView(context: Context, surfaceId: String, options: Map<String, String>): View {
        return NativeLoaderEmbeddedView(context, options).apply {
            contentDescription = options["text"]?.takeIf { it.isNotBlank() } ?: "Loading"
        }
    }

    override fun destroyView(surfaceId: String, view: View) {
        if (view is NativeLoaderEmbeddedView) {
            view.stopAnimating()
        }
    }
}
