package app.capgo.nativeloader

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

enum class NativeLoaderSurfaceStyle(val id: String) {
    SPINNER("spinner"),
    RING("ring"),
    PULSE("pulse"),
    DOTS("dots"),
    BARS("bars"),
    ORBIT("orbit"),
    WAVE("wave"),
    HALO("halo"),
    SIRI("siri"),
    ;

    companion object {
        fun resolve(raw: String?): NativeLoaderSurfaceStyle {
            val normalized = raw?.trim()?.lowercase().orEmpty()
            return entries.firstOrNull { it.id == normalized } ?: SPINNER
        }
    }
}

data class NativeLoaderSurfaceState(
    var style: NativeLoaderSurfaceStyle = NativeLoaderSurfaceStyle.SPINNER,
    var accentColor: Int = DEFAULT_ACCENT,
    var secondaryColor: Int = DEFAULT_SECONDARY,
    var text: String = "",
    var textColor: Int = DEFAULT_TEXT,
    var backgroundColor: Int? = null,
    var thickness: Float? = null,
    var speed: Double = 1.0,
    var progress: Double? = null,
    var isPlaying: Boolean = true,
) {
    fun apply(options: Map<String, String>) {
        options["style"]?.let { style = NativeLoaderSurfaceStyle.resolve(it) }
        (options["accentColor"] ?: options["color"])?.let { raw ->
            parseCssColor(raw)?.let { accentColor = it }
        }
        options["secondaryColor"]?.let { raw ->
            parseCssColor(raw)?.let { secondaryColor = it }
        } ?: options["colors"]?.let { raw ->
            val parts = raw.split(",").mapNotNull { parseCssColor(it) }
            if (parts.isNotEmpty()) accentColor = parts[0]
            if (parts.size > 1) secondaryColor = parts[1]
        }
        options["textColor"]?.let { raw ->
            parseCssColor(raw)?.let { textColor = it }
        }
        options["backgroundColor"]?.let { raw ->
            val trimmed = raw.trim().lowercase()
            backgroundColor = if (trimmed.isEmpty() || trimmed == "transparent" || trimmed == "none") {
                null
            } else {
                parseCssColor(raw)
            }
        }
        (options["text"] ?: options["message"])?.let { text = it }
        options["thickness"]?.toFloatOrNull()?.takeIf { it > 0f }?.let { thickness = it }
        applySpeed(options["speed"])
        if (options.containsKey("progress")) {
            applyProgress(options["progress"])
        }
        options["playing"]?.let { isPlaying = it != "false" && it != "0" }
    }

    fun applySpeed(raw: String?) {
        raw?.toDoubleOrNull()?.takeUnless { it.isNaN() }?.let { speed = it.coerceIn(0.1, 8.0) }
    }

    fun applyProgress(raw: String?) {
        val trimmed = raw?.trim()?.lowercase().orEmpty()
        if (trimmed.isEmpty() || trimmed == "none" || trimmed == "null" || trimmed == "indeterminate") {
            progress = null
            return
        }
        trimmed.toDoubleOrNull()?.let { parsed ->
            progress = if (parsed < 0.0) null else parsed.coerceIn(0.0, 1.0)
        }
    }

    fun interpolatedColor(fraction: Float): Int {
        val clamped = fraction.coerceIn(0f, 1f)
        val a0 = Color.alpha(accentColor)
        val r0 = Color.red(accentColor)
        val g0 = Color.green(accentColor)
        val b0 = Color.blue(accentColor)

        val a1 = Color.alpha(secondaryColor)
        val r1 = Color.red(secondaryColor)
        val g1 = Color.green(secondaryColor)
        val b1 = Color.blue(secondaryColor)

        return Color.argb(
            (a0 + (a1 - a0) * clamped).toInt().coerceIn(0, 255),
            (r0 + (r1 - r0) * clamped).toInt().coerceIn(0, 255),
            (g0 + (g1 - g0) * clamped).toInt().coerceIn(0, 255),
            (b0 + (b1 - b0) * clamped).toInt().coerceIn(0, 255),
        )
    }

    companion object {
        const val DEFAULT_ACCENT: Int = 0xFF38BDF8.toInt()
        const val DEFAULT_SECONDARY: Int = 0xFF8B5CF6.toInt()
        const val DEFAULT_TEXT: Int = 0xF2FFFFFF.toInt()

        fun fromOptions(options: Map<String, String>): NativeLoaderSurfaceState {
            return NativeLoaderSurfaceState().apply { apply(options) }
        }

        fun parseCssColor(raw: String?): Int? {
            val trimmed = raw?.trim().orEmpty()
            if (trimmed.isEmpty()) return null
            if (trimmed.startsWith("#")) {
                return parseHex(trimmed)
            }
            val lower = trimmed.lowercase()
            if (lower.startsWith("rgba(") && lower.endsWith(")")) {
                return parseRgba(lower.substring(5, lower.length - 1))
            }
            if (lower.startsWith("rgb(") && lower.endsWith(")")) {
                return parseRgb(lower.substring(4, lower.length - 1))
            }
            return try {
                Color.parseColor(trimmed)
            } catch (_: IllegalArgumentException) {
                null
            }
        }

        private fun parseHex(value: String): Int? {
            val hex = value.substring(1)
            val expanded = when (hex.length) {
                3 -> hex.map { "$it$it" }.joinToString("") + "ff"
                4 -> hex.map { "$it$it" }.joinToString("")
                6 -> hex + "ff"
                8 -> hex
                else -> return null
            }
            val parsed = expanded.toLongOrNull(16) ?: return null
            val r = ((parsed shr 24) and 0xff).toInt()
            val g = ((parsed shr 16) and 0xff).toInt()
            val b = ((parsed shr 8) and 0xff).toInt()
            val a = (parsed and 0xff).toInt()
            return Color.argb(a, r, g, b)
        }

        private fun parseRgb(inner: String): Int? {
            val parts = inner.split(",").mapNotNull { it.trim().toDoubleOrNull() }
            if (parts.size != 3) return null
            return Color.rgb(
                parts[0].toInt().coerceIn(0, 255),
                parts[1].toInt().coerceIn(0, 255),
                parts[2].toInt().coerceIn(0, 255),
            )
        }

        private fun parseRgba(inner: String): Int? {
            val parts = inner.split(",").mapNotNull { it.trim().toDoubleOrNull() }
            if (parts.size != 4) return null
            return Color.argb(
                (parts[3] * 255.0).toInt().coerceIn(0, 255),
                parts[0].toInt().coerceIn(0, 255),
                parts[1].toInt().coerceIn(0, 255),
                parts[2].toInt().coerceIn(0, 255),
            )
        }
    }
}

class NativeLoaderSurfaceRenderer {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
    }
    private val rectBuffer = RectF()

    fun render(canvas: Canvas, width: Float, height: Float, time: Double, state: NativeLoaderSurfaceState) {
        if (width <= 2f || height <= 2f) return

        state.backgroundColor?.let { bgColor ->
            val corner = min(width, height) * 0.18f
            fillPaint.shader = null
            fillPaint.color = bgColor
            rectBuffer.set(0f, 0f, width, height)
            canvas.drawRoundRect(rectBuffer, corner, corner, fillPaint)
        }

        val hasText = state.text.isNotEmpty()
        val textReserve = if (hasText) max(22f, min(height * 0.28f, 44f)) else 0f
        val graphicHeight = max(16f, height - textReserve)
        val graphicSize = min(width, graphicHeight) * if (hasText) 0.78f else 0.82f
        val centerX = width * 0.5f
        val centerY = if (hasText) graphicHeight * 0.5f + height * 0.03f else height * 0.5f
        val strokeWidth = resolveStrokeWidth(graphicSize, state.thickness)

        when (state.style) {
            NativeLoaderSurfaceStyle.SPINNER -> drawSpinner(canvas, centerX, centerY, graphicSize, time, state)
            NativeLoaderSurfaceStyle.RING -> drawRing(canvas, centerX, centerY, graphicSize, strokeWidth, time, state)
            NativeLoaderSurfaceStyle.PULSE -> drawPulse(canvas, centerX, centerY, graphicSize, strokeWidth, time, state)
            NativeLoaderSurfaceStyle.DOTS -> drawDots(canvas, centerX, centerY, graphicSize, time, state)
            NativeLoaderSurfaceStyle.BARS -> drawBars(canvas, centerX, centerY, graphicSize, time, state)
            NativeLoaderSurfaceStyle.ORBIT -> drawOrbit(canvas, centerX, centerY, graphicSize, strokeWidth, time, state)
            NativeLoaderSurfaceStyle.WAVE -> drawWave(canvas, centerX, centerY, graphicSize, strokeWidth, time, state)
            NativeLoaderSurfaceStyle.HALO -> drawHalo(canvas, centerX, centerY, graphicSize, strokeWidth, time, state)
            NativeLoaderSurfaceStyle.SIRI -> drawSiri(canvas, centerX, centerY, graphicSize, time, state)
        }

        if (state.progress != null) {
            when (state.style) {
                NativeLoaderSurfaceStyle.DOTS, NativeLoaderSurfaceStyle.ORBIT, NativeLoaderSurfaceStyle.WAVE,
                NativeLoaderSurfaceStyle.HALO, NativeLoaderSurfaceStyle.SIRI ->
                    drawRing(canvas, centerX, centerY, graphicSize * 1.16f, strokeWidth * 0.5f, time, state)
                else -> Unit
            }
        }

        if (hasText) {
            drawCaption(
                canvas = canvas,
                text = state.text,
                color = state.textColor,
                width = width,
                topY = centerY + graphicSize * 0.5f + max(6f, height * 0.04f),
                availableHeight = textReserve,
            )
        }
    }

    private fun resolveStrokeWidth(graphicSize: Float, custom: Float?): Float {
        if (custom != null && custom > 0f) {
            return custom.coerceIn(1.5f, max(1.5f, graphicSize * 0.22f))
        }
        return max(2.5f, graphicSize * 0.085f)
    }

    private fun drawSpinner(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val spokeCount = 12
        val innerRadius = size * 0.22f
        val outerRadius = size * 0.44f
        val spokeWidth = max(2.2f, size * 0.068f)
        val activePosition = ((time * 1.15) % 1.0) * spokeCount

        strokePaint.shader = null
        strokePaint.strokeWidth = spokeWidth

        for (index in 0 until spokeCount) {
            val angle = (index.toDouble() / spokeCount) * PI * 2.0 - PI * 0.5
            val intensity = if (state.progress != null) {
                val filled = (state.progress ?: 0.0) * spokeCount
                if (index < filled) 1f else 0.18f
            } else {
                var distance = activePosition - index
                if (distance < 0.0) distance += spokeCount
                val normalized = 1.0 - (distance / spokeCount)
                (0.16 + 0.84 * normalized.pow(2.1)).toFloat()
            }

            val baseColor = state.interpolatedColor((index.toFloat() / spokeCount) * 0.45f)
            strokePaint.color = scaleAlpha(baseColor, intensity)

            val cosA = cos(angle).toFloat()
            val sinA = sin(angle).toFloat()
            canvas.drawLine(
                centerX + cosA * innerRadius,
                centerY + sinA * innerRadius,
                centerX + cosA * outerRadius,
                centerY + sinA * outerRadius,
                strokePaint,
            )
        }
    }

    private fun drawRing(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        strokeWidth: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val radius = max(4f, (size - strokeWidth) * 0.44f)
        rectBuffer.set(centerX - radius, centerY - radius, centerX + radius, centerY + radius)
        strokePaint.shader = null
        strokePaint.strokeWidth = strokeWidth

        strokePaint.color = scaleAlpha(state.accentColor, 0.18f)
        canvas.drawOval(rectBuffer, strokePaint)

        val sweepRatio = state.progress ?: (0.28 + 0.44 * (0.5 + 0.5 * sin(time * 2.2)))
        if (sweepRatio == 0.0) return
        val startDeg = if (state.progress == null) {
            ((time * 3.4 * 180.0 / PI) - 90.0).toFloat()
        } else {
            -90f
        }
        val totalSweepDeg = (max(0.02, sweepRatio) * 360.0).toFloat()
        val segments = 24

        for (step in 0 until segments) {
            val frac0 = step.toFloat() / segments
            val frac1 = (step + 1).toFloat() / segments
            val segStart = startDeg + totalSweepDeg * frac0
            val segSweep = totalSweepDeg * (frac1 - frac0) + 1.5f
            strokePaint.color = state.interpolatedColor(frac1)
            canvas.drawArc(rectBuffer, segStart, segSweep, false, strokePaint)
        }
    }

    private fun drawPulse(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        strokeWidth: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val ringCount = 3
        val maxRadius = size * 0.46f
        strokePaint.shader = null
        strokePaint.strokeWidth = max(2f, strokeWidth * 0.72f)

        for (index in 0 until ringCount) {
            val basePhase = time * 0.78 + index.toDouble() / ringCount
            val phase = state.progress ?: (basePhase % 1.0).let { if (it < 0.0) it + 1.0 else it }
            val eased = 1.0 - (1.0 - phase).pow(2.2)
            val radius = max(3f, maxRadius * (0.16 + eased * 0.84).toFloat())
            val fade = max(0.0, 1.0 - phase).toFloat()
            val baseColor = state.interpolatedColor(index.toFloat() / ringCount)
            strokePaint.color = scaleAlpha(baseColor, fade * 0.92f)
            canvas.drawCircle(centerX, centerY, radius, strokePaint)
        }

        val coreScale = (0.88 + 0.14 * sin(time * 4.5)).toFloat()
        fillPaint.shader = null
        fillPaint.color = state.accentColor
        canvas.drawCircle(centerX, centerY, size * 0.11f * coreScale, fillPaint)
    }

    private fun drawDots(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val count = 3
        val baseRadius = size * 0.11f
        val spacing = size * 0.30f
        val startX = centerX - spacing
        fillPaint.shader = null

        for (index in 0 until count) {
            val wave = sin(time * 5.2 - index * 0.85)
            val bounce = wave.toFloat() * size * 0.14f
            val scale = (0.78 + 0.28 * ((wave + 1.0) * 0.5)).toFloat()
            val alpha = (0.45 + 0.55 * ((wave + 1.0) * 0.5)).toFloat()
            val baseColor = state.interpolatedColor(index.toFloat() / max(1, count - 1))
            fillPaint.color = scaleAlpha(baseColor, alpha)
            canvas.drawCircle(startX + index * spacing, centerY - bounce, baseRadius * scale, fillPaint)
        }
    }

    private fun drawBars(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val count = 5
        val barWidth = max(3f, size * 0.11f)
        val gap = size * 0.065f
        val totalWidth = barWidth * count + gap * (count - 1)
        val startX = centerX - totalWidth * 0.5f
        fillPaint.shader = null

        for (index in 0 until count) {
            val progress = state.progress
            val ratio = if (progress != null) {
                val threshold = (index + 1).toDouble() / count
                when {
                    progress >= threshold -> 0.92
                    progress > index.toDouble() / count -> 0.62
                    else -> 0.26
                }
            } else {
                0.28 + 0.72 * ((sin(time * 5.4 + index * 0.72) + 1.0) * 0.5)
            }
            val barHeight = max(barWidth, size * 0.70f * ratio.toFloat())
            val barX = startX + index * (barWidth + gap)
            val barY = centerY - barHeight * 0.5f
            rectBuffer.set(barX, barY, barX + barWidth, barY + barHeight)
            fillPaint.color = state.interpolatedColor(index.toFloat() / max(1, count - 1))
            canvas.drawRoundRect(rectBuffer, barWidth * 0.5f, barWidth * 0.5f, fillPaint)
        }
    }

    private fun drawOrbit(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        strokeWidth: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val orbitRadius = size * 0.36f
        strokePaint.shader = null
        strokePaint.strokeWidth = max(1.5f, strokeWidth * 0.5f)
        strokePaint.color = scaleAlpha(state.accentColor, 0.18f)
        canvas.drawCircle(centerX, centerY, orbitRadius, strokePaint)

        val dotCount = 6
        val dotRadius = size * 0.068f
        fillPaint.shader = null
        for (index in 0 until dotCount) {
            val angle = time * 2.8 + index * (PI * 2.0 / dotCount)
            val posX = centerX + cos(angle).toFloat() * orbitRadius
            val posY = centerY + sin(angle).toFloat() * orbitRadius
            val alpha = (0.35 + 0.65 * (index + 1).toDouble() / dotCount).toFloat()
            val baseColor = state.interpolatedColor(index.toFloat() / dotCount)
            fillPaint.color = scaleAlpha(baseColor, alpha)
            canvas.drawCircle(posX, posY, dotRadius, fillPaint)
        }
    }

    private fun drawWave(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        strokeWidth: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val waveWidth = size * 0.86f
        val startX = centerX - waveWidth * 0.5f
        val amplitude = size * 0.18f
        val steps = 28
        strokePaint.shader = null
        strokePaint.strokeWidth = max(2.5f, strokeWidth * 0.8f)

        for (step in 0 until steps) {
            val frac0 = step.toFloat() / steps
            val frac1 = (step + 1).toFloat() / steps
            val posX0 = startX + waveWidth * frac0
            val posX1 = startX + waveWidth * frac1
            val posY0 = centerY + sin(frac0 * PI * 2.0 + time * 4.2).toFloat() * amplitude
            val posY1 = centerY + sin(frac1 * PI * 2.0 + time * 4.2).toFloat() * amplitude
            strokePaint.color = state.interpolatedColor(frac1)
            canvas.drawLine(posX0, posY0, posX1, posY1, strokePaint)
        }
    }

    private fun drawHalo(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        strokeWidth: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        val radius = size * 0.36f
        rectBuffer.set(centerX - radius, centerY - radius, centerX + radius, centerY + radius)
        strokePaint.shader = null
        strokePaint.strokeWidth = max(strokeWidth * 1.45f, size * 0.13f)

        val segments = 32
        val baseDeg = ((time * 2.4) * 180.0 / PI).toFloat()
        val stepDeg = 360f / segments
        for (step in 0 until segments) {
            val frac = step.toFloat() / segments
            val blend = (0.5 + 0.5 * sin(frac * PI * 2.0)).toFloat()
            strokePaint.color = scaleAlpha(state.interpolatedColor(blend), 0.82f)
            canvas.drawArc(rectBuffer, baseDeg + step * stepDeg, stepDeg + 3f, false, strokePaint)
        }
    }

    private fun drawSiri(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        size: Float,
        time: Double,
        state: NativeLoaderSurfaceState,
    ) {
        fillPaint.alpha = 255
        val orbRadius = size * 0.25f
        val orbitOffset = size * 0.13f
        for (index in 0 until 4) {
            val angle = time * 2.1 + index * PI * 0.5
            val scale = (0.76 + 0.22 * sin(angle + index)).toFloat()
            val radius = max(2f, orbRadius * scale * 1.35f)
            val posX = centerX + cos(angle).toFloat() * orbitOffset
            val posY = centerY + sin(angle * 1.15).toFloat() * orbitOffset
            val baseColor = state.interpolatedColor(index / 3f)
            fillPaint.shader = RadialGradient(
                posX,
                posY,
                radius,
                intArrayOf(
                    scaleAlpha(baseColor, 0.92f),
                    scaleAlpha(baseColor, 0.32f),
                    scaleAlpha(baseColor, 0f),
                ),
                floatArrayOf(0f, 0.55f, 1f),
                Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(posX, posY, radius, fillPaint)
        }
        fillPaint.shader = null
    }

    private fun drawCaption(
        canvas: Canvas,
        text: String,
        color: Int,
        width: Float,
        topY: Float,
        availableHeight: Float,
    ) {
        val fontSize = max(11f, min(availableHeight * 0.55f, width * 0.095f))
        textPaint.color = color
        textPaint.textSize = fontSize
        val metrics = textPaint.fontMetrics
        val baseline = min(topY - metrics.ascent, topY + availableHeight - metrics.descent)
        canvas.drawText(text, width * 0.5f, baseline, textPaint)
    }

    private fun scaleAlpha(color: Int, multiplier: Float): Int {
        val nextAlpha = (Color.alpha(color) * multiplier.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(nextAlpha, Color.red(color), Color.green(color), Color.blue(color))
    }
}
