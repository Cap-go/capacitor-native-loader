package app.capgo.nativeloader

import android.animation.ValueAnimator
import android.animation.ObjectAnimator
import android.app.Activity
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.SweepGradient
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Build
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.LinearInterpolator
import android.view.animation.PathInterpolator
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.widget.AppCompatImageView
import androidx.core.view.WindowInsetsCompat
import com.airbnb.lottie.LottieAnimationView
import com.airbnb.lottie.LottieDrawable
import java.io.File
import java.net.URL
import java.net.URLDecoder
import java.util.UUID
import java.util.concurrent.CountDownLatch
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

object NativeLoader {
    private const val VERSION = "native"
    private val mainHandler = Handler(Looper.getMainLooper())
    private val defaults = mutableMapOf<String, Any?>()
    private val timers = mutableMapOf<String, Runnable>()
    private var overlay: NativeLoaderOverlay? = null
    private var overlayActivity: Activity? = null
    private var webView: View? = null
    private var webViewSnapshot: WebViewSnapshot? = null
    private var restoreWebViewOnHide = true

    /** Loaders waiting for `showDelay`, in call order. */
    private val pendingShows = linkedMapOf<String, PendingShow>()

    /** Hides deferred until `minVisibleDuration` has passed. */
    private val deferredHides = mutableMapOf<String, Runnable>()
    private val shownAt = mutableMapOf<String, Long>()

    private class PendingShow(var activity: Activity, val options: MutableMap<String, Any?>, var webView: View?) {
        var runnable: Runnable? = null
    }

    @JvmStatic
    fun getPluginVersion(): String = VERSION

    @JvmStatic
    fun configure(defaults: Map<String, Any?>) {
        runOnMain {
            this.defaults.putAll(defaults)
        }
    }

    @JvmStatic
    @JvmOverloads
    fun show(activity: Activity, options: Map<String, Any?> = emptyMap(), webView: View? = null): String {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            var id = ""
            val latch = CountDownLatch(1)
            mainHandler.post {
                id = show(activity, options, webView)
                latch.countDown()
            }
            latch.await()
            return id
        }

        val merged = defaults.toMutableMap().apply { putAll(options) }
        val id = merged["id"] as? String ?: "loader-${UUID.randomUUID()}"
        merged["id"] = id
        this.webView = webView ?: this.webView

        pendingShows[id]?.let { pending ->
            // Still waiting for `showDelay`: keep the timer, refresh the options.
            pending.options.putAll(merged)
            pending.activity = activity
            if (webView != null) pending.webView = webView
            return id
        }

        val isVisible = overlay?.items?.containsKey(id) == true
        val delay = clampTiming(number(merged["showDelay"]))
        if (delay > 0 && !isVisible) {
            // Keep the WebView with the pending show so a later call cannot retarget its layout.
            val pending = PendingShow(activity, merged, this.webView)
            val runnable = Runnable {
                pendingShows.remove(id)?.let { present(it.activity, it.options, it.webView) }
            }
            pending.runnable = runnable
            pendingShows[id] = pending
            mainHandler.postDelayed(runnable, delay.toLong())
            return id
        }

        present(activity, merged, this.webView)
        return id
    }

    private fun present(activity: Activity, options: Map<String, Any?>, targetWebView: View?) {
        val item = LoaderItem(options)

        (options["webView"] as? Map<*, *>)?.let {
            restoreWebViewOnHide = bool(it["restoreOnHide"]) ?: true
            setWebViewLayout(it.toStringMap(), targetWebView)
        }

        val targetOverlay = ensureOverlay(activity)
        // Showing again retargets a loader that is waiting for `minVisibleDuration` to hide.
        deferredHides.remove(item.id)?.let { mainHandler.removeCallbacks(it) }
        val wasVisible = targetOverlay.items.containsKey(item.id)
        targetOverlay.show(item, animateIn = !wasVisible)
        scheduleAutoHide(item)
        if (!wasVisible) {
            shownAt[item.id] = SystemClock.uptimeMillis()
            targetOverlay.root.announceForAccessibility(item.spokenLabel)
        }
    }

    @JvmStatic
    fun update(options: Map<String, Any?>) {
        runOnMain {
            val id = options["id"] as? String ?: return@runOnMain
            pendingShows[id]?.let { pending ->
                pending.options.putAll(options)
                return@runOnMain
            }
            val current = overlay?.items?.get(id) ?: return@runOnMain
            val merged = current.rawOptions.toMutableMap().apply { putAll(options) }
            val item = LoaderItem(merged)
            overlay?.show(item)
            scheduleAutoHide(item)
        }
    }

    @JvmStatic
    @JvmOverloads
    fun setProgress(id: String? = null, progress: Double) {
        runOnMain {
            if (id != null) {
                pendingShows[id]?.let { pending ->
                    pending.options["progress"] = progress.coerceIn(0.0, 1.0)
                    return@runOnMain
                }
            }
            val overlay = overlay ?: return@runOnMain
            val targetId = id ?: overlay.items.keys.lastOrNull() ?: return@runOnMain
            val current = overlay.items[targetId] ?: return@runOnMain
            val merged = current.rawOptions.toMutableMap()
            merged["progress"] = progress.coerceIn(0.0, 1.0)
            overlay.show(LoaderItem(merged))
        }
    }

    @JvmStatic
    @JvmOverloads
    fun hide(id: String? = null, animated: Boolean = true, restoreWebView: Boolean = true) {
        runOnMain {
            val targetId = id ?: overlay?.items?.keys?.lastOrNull() ?: pendingShows.keys.lastOrNull() ?: return@runOnMain
            hideItem(targetId, animated, restoreWebView)
        }
    }

    @JvmStatic
    @JvmOverloads
    fun hideAll(animated: Boolean = true, restoreWebView: Boolean = true) {
        runOnMain {
            pendingShows.keys.toList().forEach { cancelPendingShow(it) }
            overlay?.items?.keys?.toList()?.forEach { hideItem(it, animated, restoreWebView) }
        }
    }

    private fun hideItem(targetId: String, animated: Boolean, restoreWebView: Boolean) {
        if (pendingShows.containsKey(targetId)) {
            // Hidden before `showDelay` elapsed: it never appears.
            cancelPendingShow(targetId)
            return
        }
        val overlay = overlay ?: return
        val item = overlay.items[targetId] ?: return
        // Already waiting for `minVisibleDuration`.
        if (deferredHides.containsKey(targetId)) return

        timers.remove(targetId)?.let { mainHandler.removeCallbacks(it) }

        val elapsed = SystemClock.uptimeMillis() - (shownAt[targetId] ?: 0L)
        val remaining = item.minVisibleDuration.toLong() - elapsed
        if (remaining > 0) {
            val runnable = Runnable {
                deferredHides.remove(targetId)
                dismiss(targetId, animated, restoreWebView)
            }
            deferredHides[targetId] = runnable
            mainHandler.postDelayed(runnable, remaining)
            return
        }

        dismiss(targetId, animated, restoreWebView)
    }

    private fun dismiss(targetId: String, animated: Boolean, restoreWebView: Boolean) {
        val overlay = overlay ?: return
        shownAt.remove(targetId)
        overlay.hide(targetId, animated) {
            if (overlay.items.isEmpty() && restoreWebView && restoreWebViewOnHide) {
                resetWebViewLayout(animated)
            }
        }
    }

    private fun cancelPendingShow(id: String) {
        pendingShows.remove(id)?.runnable?.let { mainHandler.removeCallbacks(it) }
    }

    @JvmStatic
    fun getState(): Pair<Boolean, List<String>> {
        val ids = overlay?.items?.keys?.toList().orEmpty()
        return Pair(ids.isNotEmpty(), ids)
    }

    @JvmStatic
    @JvmOverloads
    fun setWebViewLayout(options: Map<String, Any?>, webView: View? = null) {
        runOnMain {
            val target = webView ?: this.webView ?: return@runOnMain
            this.webView = target
            val mode = options["mode"] as? String ?: "none"
            if (mode == "none") return@runOnMain

            if (webViewSnapshot == null) {
                webViewSnapshot = WebViewSnapshot(target)
            }

            val apply = {
                when (mode) {
                    "resize" -> applyResize(target, options)
                    "inset" -> applyInset(target, options)
                }
            }

            if (bool(options["animated"]) != false) {
                target.animate().setDuration(180).withStartAction { apply() }.start()
            } else {
                apply()
            }
        }
    }

    @JvmStatic
    @JvmOverloads
    fun resetWebViewLayout(animated: Boolean = true) {
        runOnMain {
            val target = webView ?: return@runOnMain
            val snapshot = webViewSnapshot ?: return@runOnMain
            val apply = {
                snapshot.restore(target)
                webViewSnapshot = null
            }
            if (animated) {
                target.animate().setDuration(180).withStartAction { apply() }.start()
            } else {
                apply()
            }
        }
    }

    private fun ensureOverlay(activity: Activity): NativeLoaderOverlay {
        if (overlay == null || overlayActivity !== activity) {
            overlay?.destroy()
            overlayActivity = activity
            overlay = NativeLoaderOverlay(activity)
        }
        return overlay!!
    }

    private fun scheduleAutoHide(item: LoaderItem) {
        timers.remove(item.id)?.let { mainHandler.removeCallbacks(it) }
        val autoHide = item.autoHide ?: return
        if (autoHide <= 0) return

        val runnable = Runnable { hide(item.id) }
        timers[item.id] = runnable
        mainHandler.postDelayed(runnable, autoHide.toLong())
    }

    private fun applyResize(target: View, options: Map<String, Any?>) {
        val params = target.layoutParams
        val frame = (options["frame"] as? Map<*, *>)?.toStringMap()
        if (frame != null) {
            params.width = number(frame["width"])?.toPx(target.context) ?: params.width
            params.height = number(frame["height"])?.toPx(target.context) ?: params.height
            if (params is ViewGroup.MarginLayoutParams) {
                params.leftMargin = number(frame["x"])?.toPx(target.context) ?: params.leftMargin
                params.topMargin = number(frame["y"])?.toPx(target.context) ?: params.topMargin
            }
        } else if (params is ViewGroup.MarginLayoutParams) {
            val insets = Insets.from((options["insets"] as? Map<*, *>)?.toStringMap(), target.context)
            params.setMargins(insets.left, insets.top, insets.right, insets.bottom)
        }
        target.layoutParams = params
        target.requestLayout()
    }

    private fun applyInset(target: View, options: Map<String, Any?>) {
        val insets = Insets.from((options["insets"] as? Map<*, *>)?.toStringMap(), target.context)
        target.setPadding(insets.left, insets.top, insets.right, insets.bottom)
        if (target is WebView) {
            target.clipToPadding = false
        }
    }

    private fun runOnMain(work: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            work()
        } else {
            mainHandler.post(work)
        }
    }
}

class NativeLoaderOverlay(private val activity: Activity) {
    val root = LoaderOverlayLayout(activity)
    val items = linkedMapOf<String, LoaderItem>()
    private val views = mutableMapOf<String, View>()

    /** Floating cards, scaled on enter/exit while the full-screen container (and scrim) only fades. */
    private val cards = mutableMapOf<String, View>()

    /** Views still running their exit animation, so a re-show can detach them at once. */
    private val exitingViews = mutableMapOf<String, List<View>>()
    private var savedContentA11yImportance: Int? = null

    /**
     * Views placed against the safe area (system bars and display cutout), by
     * placement. Their margins are recomputed whenever the overlay is laid out or
     * receives new insets, so a fold, unfold or rotation never leaves them at the
     * previous window's offsets.
     */
    private val safeAreaViews = mutableMapOf<View, String>()

    init {
        root.layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> applySafeArea() }
        root.setOnApplyWindowInsetsListener { view, insets ->
            view.post { applySafeArea() }
            insets
        }
        (activity.window.decorView as? ViewGroup)?.addView(root)
    }

    fun show(item: LoaderItem, animateIn: Boolean = false) {
        // Showing an id again during its exit: drop the fading copy (and its scrim) now.
        // `withEndAction` does not run on cancel, so the view is removed explicitly.
        exitingViews.remove(item.id)?.let { exiting ->
            exiting.forEach { it.animate().cancel() }
            forgetSafeAreaViews(exiting.first())
            root.removeView(exiting.first())
        }
        hide(item.id, animated = false)
        items[item.id] = item
        val view = buildItemView(item)
        views[item.id] = view
        root.addView(view)
        updateTouchMode()
        if (animateIn) {
            view.alpha = 0f
            view.animate().alpha(1f).setDuration(ENTER_DURATION_MS).setInterpolator(enterInterpolator()).start()
            cards[item.id]?.let { card ->
                card.scaleX = 0.96f
                card.scaleY = 0.96f
                card.animate().scaleX(1f).scaleY(1f).setDuration(ENTER_DURATION_MS).setInterpolator(enterInterpolator()).start()
            }
        }
    }

    fun hide(id: String, animated: Boolean, after: () -> Unit = {}) {
        val view = views[id]
        val card = cards.remove(id)
        items.remove(id)
        views.remove(id)
        if (view == null) {
            updateTouchMode()
            after()
            return
        }

        val remove = {
            exitingViews.remove(id)
            forgetSafeAreaViews(view)
            root.removeView(view)
            updateTouchMode()
            after()
        }

        if (animated) {
            exitingViews[id] = listOfNotNull(view, card)
            // Exit is shorter than the entrance; only the card scales so the scrim never shows its edges.
            card?.animate()?.scaleX(0.96f)?.scaleY(0.96f)?.setDuration(EXIT_DURATION_MS)?.setInterpolator(enterInterpolator())?.start()
            view.animate().alpha(0f).setDuration(EXIT_DURATION_MS).setInterpolator(enterInterpolator()).withEndAction { remove() }.start()
        } else {
            view.animate().cancel()
            remove()
        }
    }

    fun hideAll(animated: Boolean, after: () -> Unit = {}) {
        val ids = items.keys.toList()
        if (ids.isEmpty()) {
            after()
            return
        }
        var remaining = ids.size
        ids.forEach { id ->
            hide(id, animated) {
                remaining -= 1
                if (remaining == 0) after()
            }
        }
    }

    fun destroy() {
        setContentHiddenFromAccessibility(false)
        exitingViews.values.flatten().forEach { it.animate().cancel() }
        exitingViews.clear()
        safeAreaViews.clear()
        root.removeAllViews()
        (root.parent as? ViewGroup)?.removeView(root)
        items.clear()
        views.clear()
        cards.clear()
    }

    private fun updateTouchMode() {
        root.blocksTouches = items.values.any { it.interactionMode == "block" }
        root.loaderOnlyTouches = items.values.any { it.interactionMode == "loaderOnly" }
        root.hitViews = views.values.flatMap { collectHitViews(it) }
        setContentHiddenFromAccessibility(root.blocksTouches)
    }

    /**
     * Blocking touches does not stop TalkBack from focusing and activating the
     * app behind the overlay, so hide the activity content from accessibility
     * while a blocking loader is visible and restore it afterwards.
     */
    private fun setContentHiddenFromAccessibility(hidden: Boolean) {
        val content = activity.findViewById<View>(android.R.id.content) ?: return
        if (hidden) {
            if (savedContentA11yImportance == null) {
                savedContentA11yImportance = content.importantForAccessibility
                content.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            }
        } else {
            savedContentA11yImportance?.let { content.importantForAccessibility = it }
            savedContentA11yImportance = null
        }
    }

    private fun applyAccessibility(view: View, item: LoaderItem) {
        view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        val percent = item.progress?.let { "${(it * 100).toInt()}%" }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            view.contentDescription = item.spokenLabel
            percent?.let { view.stateDescription = it }
        } else {
            // No stateDescription before API 30: speak the progress with the label.
            view.contentDescription = percent?.let { "${item.spokenLabel}, $it" } ?: item.spokenLabel
        }
    }

    private fun collectHitViews(view: View): List<View> {
        val tag = view.getTag(R.id.native_loader_hit_view)
        if (tag == true) return listOf(view)
        if (view is ViewGroup) {
            return (0 until view.childCount).flatMap { collectHitViews(view.getChildAt(it)) }
        }
        return emptyList()
    }

    private fun buildItemView(item: LoaderItem): View {
        val container = FrameLayout(activity)
        container.layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        item.scrimColor?.let { container.setBackgroundColor(it) }

        if (item.style == "siri-v2") {
            val edge = SiriV2AroundLoaderView(activity, item)
            edge.setTag(R.id.native_loader_hit_view, true)
            applyAccessibility(edge, item)
            container.addView(edge, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            return container
        }

        if (item.placement == "around") {
            val around = AroundLoaderView(activity, item)
            around.setTag(R.id.native_loader_hit_view, true)
            applyAccessibility(around, item)
            container.addView(around, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            return container
        }

        if (item.style == "chrome") {
            val chrome = buildGraphic(item)
            chrome.setTag(R.id.native_loader_hit_view, true)
            applyAccessibility(chrome, item)
            val params = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dp(max(item.thickness, 3.0)),
                Gravity.TOP,
            )
            container.addView(chrome, params)
            trackSafeArea(chrome, SAFE_AREA_CHROME)
            return container
        }

        val card = LinearLayout(activity)
        card.orientation = LinearLayout.VERTICAL
        card.gravity = Gravity.CENTER
        card.setPadding(dp(18), dp(18), dp(18), dp(18))
        card.elevation = dp(14).toFloat()
        card.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(item.cornerRadius).toFloat()
            setColor(item.backgroundColor ?: Color.argb(174, 10, 12, 18))
            setStroke(1, Color.argb(24, 255, 255, 255))
        }
        card.setTag(R.id.native_loader_hit_view, true)
        applyAccessibility(card, item)
        cards[item.id] = card

        val graphic = buildGraphic(item)
        graphic.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        card.addView(graphic, LinearLayout.LayoutParams(dp(item.size), dp(item.size)))

        if (item.message.isNotBlank()) {
            val message = TextView(activity)
            message.text = item.message
            message.setTextColor(Color.WHITE)
            message.textSize = 14f
            message.gravity = Gravity.CENTER
            message.typeface = android.graphics.Typeface.DEFAULT_BOLD
            // Spoken through the card's content description instead.
            message.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            // Keep long messages readable on wide (unfolded / tablet) windows.
            message.maxWidth = dp(280)
            val params = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            params.topMargin = dp(12)
            card.addView(message, params)
        }

        // Only `custom` uses the frame: a frame kept from an earlier custom placement must not pin a
        // built-in placement, which follows the window and its safe area instead.
        val customFrame = if (item.placement == "custom") item.frame else null
        val params = FrameLayout.LayoutParams(
            customFrame?.width?.toPx(activity) ?: FrameLayout.LayoutParams.WRAP_CONTENT,
            customFrame?.height?.toPx(activity) ?: FrameLayout.LayoutParams.WRAP_CONTENT,
            gravityFor(item.placement),
        )
        customFrame?.let {
            params.leftMargin = it.x.toPx(activity)
            params.topMargin = it.y.toPx(activity)
            params.gravity = Gravity.TOP or Gravity.LEFT
        }
        container.addView(card, params)
        // Floating cards are laid out inside the container's padding (the safe
        // area, at least 16dp per side), so `center` stays centred in the usable
        // rectangle even when opposite insets differ. The scrim background still
        // covers the whole container.
        if (customFrame == null) trackSafeArea(container, SAFE_AREA_CARD)
        return container
    }

    private fun buildGraphic(item: LoaderItem): View {
        if (item.style == "lottie" && item.asset != null) {
            // Reduced motion: `pause` (or `system` with animations removed) holds a
            // static middle frame; `slow` plays at about a third of the speed.
            val paused = nativeLoaderShouldPauseMotion(activity, item)
            val slowScale = if (nativeLoaderShouldSlowMotion(activity, item)) 0.35 else 1.0
            val play = item.asset.autoPlay && !paused
            return LottieAnimationView(activity).apply {
                setBackgroundColor(Color.TRANSPARENT)
                repeatCount = if (item.asset.loop) LottieDrawable.INFINITE else 0
                speed = (item.asset.speed * slowScale).toFloat()
                scaleType = ImageView.ScaleType.FIT_CENTER
                addLottieOnCompositionLoadedListener {
                    if (play) playAnimation() else if (paused) progress = 0.5f
                }
                loadLottie(item.asset, this)
                if (play) playAnimation() else if (paused) progress = 0.5f
            }
        }

        if (item.style == "image" && item.asset != null) {
            return AppCompatImageView(activity).apply {
                scaleType = ImageView.ScaleType.FIT_CENTER
                loadImage(item.asset.source, this)
                if (item.progress != null) {
                    rotation = (item.progress * 360).toFloat()
                } else if (item.asset.autoPlay && !nativeLoaderShouldPauseMotion(activity, item)) {
                    val cycleDuration = max(120.0, item.duration / max(0.1, item.asset.speed)).toLong()
                    val animator = ObjectAnimator.ofFloat(this, View.ROTATION, 0f, 360f).apply {
                        duration = cycleDuration
                        repeatCount = if (item.asset.loop) ValueAnimator.INFINITE else 0
                        interpolator = LinearInterpolator()
                    }
                    addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                        override fun onViewAttachedToWindow(view: View) {
                            animator.start()
                        }

                        override fun onViewDetachedFromWindow(view: View) {
                            animator.cancel()
                        }
                    })
                    if (isAttachedToWindow) animator.start()
                }
            }
        }

        return NativeLoaderGraphicView(activity, item)
    }

    private fun loadLottie(asset: LoaderAsset, view: LottieAnimationView) {
        val source = asset.source
        when {
            source.startsWith("data:") -> dataFromDataUrl(source)?.toString(Charsets.UTF_8)?.let {
                view.setAnimationFromJson(it, "native-loader-${UUID.randomUUID()}")
            }
            source.trimStart().startsWith("{") -> view.setAnimationFromJson(source, "native-loader-${UUID.randomUUID()}")
            source.startsWith("http://") || source.startsWith("https://") -> view.setAnimationFromUrl(source)
            source.startsWith("file://") -> view.setAnimationFromJson(File(URL(source).path).readText(), source)
            File(source).exists() -> view.setAnimationFromJson(File(source).readText(), source)
            else -> view.setAnimation(source)
        }
    }

    private fun loadImage(source: String, imageView: AppCompatImageView) {
        when {
            source.startsWith("data:") -> dataFromDataUrl(source)?.let {
                imageView.setImageBitmap(BitmapFactory.decodeByteArray(it, 0, it.size))
            }
            source.startsWith("file://") -> imageView.setImageBitmap(BitmapFactory.decodeFile(URL(source).path))
            File(source).exists() -> imageView.setImageBitmap(BitmapFactory.decodeFile(source))
            source.startsWith("http://") || source.startsWith("https://") -> Thread {
                val bitmap = URL(source).openStream().use { BitmapFactory.decodeStream(it) }
                imageView.post { imageView.setImageBitmap(bitmap) }
            }.start()
            else -> {
                val id = activity.resources.getIdentifier(source.substringBeforeLast("."), "drawable", activity.packageName)
                if (id != 0) imageView.setImageResource(id)
            }
        }
    }

    private fun gravityFor(placement: String): Int = when (placement) {
        "top" -> Gravity.TOP or Gravity.CENTER_HORIZONTAL
        "bottom" -> Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        "left" -> Gravity.LEFT or Gravity.CENTER_VERTICAL
        "right" -> Gravity.RIGHT or Gravity.CENTER_VERTICAL
        else -> Gravity.CENTER
    }

    private fun dp(value: Number): Int = value.toDouble().toPx(activity)

    /** Strong ease-out, cubic-bezier(0.23, 1, 0.32, 1). */
    private fun enterInterpolator() = PathInterpolator(0.23f, 1f, 0.32f, 1f)

    private companion object {
        const val ENTER_DURATION_MS = 220L
        const val EXIT_DURATION_MS = 160L
        const val SAFE_AREA_CARD = "card"
        const val SAFE_AREA_CHROME = "chrome"
    }

    private fun trackSafeArea(view: View, kind: String) {
        safeAreaViews[view] = kind
        applySafeArea(view, kind, safeAreaInsets())
    }

    private fun forgetSafeAreaViews(container: View) {
        safeAreaViews.keys.removeAll { it === container || it.parent === container }
    }

    private fun applySafeArea() {
        if (safeAreaViews.isEmpty()) return
        val insets = safeAreaInsets()
        safeAreaViews.forEach { (view, kind) -> applySafeArea(view, kind, insets) }
    }

    private fun applySafeArea(view: View, kind: String, insets: android.graphics.Rect) {
        if (kind == SAFE_AREA_CARD) {
            // `view` is the card's full-screen container: pad it to the safe area.
            val base = dp(16)
            val left = max(base, insets.left)
            val top = max(base, insets.top)
            val right = max(base, insets.right)
            val bottom = max(base, insets.bottom)
            if (view.paddingLeft == left && view.paddingTop == top && view.paddingRight == right && view.paddingBottom == bottom) return
            view.setPadding(left, top, right, bottom)
            return
        }
        val params = view.layoutParams as? FrameLayout.LayoutParams ?: return
        if (params.leftMargin == insets.left && params.topMargin == insets.top && params.rightMargin == insets.right) return
        params.setMargins(insets.left, insets.top, insets.right, 0)
        view.layoutParams = params
    }

    /**
     * System bar and display cutout insets that overlap the overlay, in px. The
     * overlay is a child of the decor view, which may already be inset by the
     * system bars (non edge-to-edge apps), so only the overlapping part counts.
     */
    private fun safeAreaInsets(): android.graphics.Rect {
        val raw = root.rootWindowInsets ?: activity.window.decorView.rootWindowInsets ?: return android.graphics.Rect()
        val insets = WindowInsetsCompat.toWindowInsetsCompat(raw, root)
            .getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val window = root.rootView
        val location = IntArray(2)
        root.getLocationInWindow(location)
        val width = if (root.width > 0) root.width else window.width - location[0]
        val height = if (root.height > 0) root.height else window.height - location[1]
        return android.graphics.Rect(
            max(0, insets.left - location[0]),
            max(0, insets.top - location[1]),
            max(0, insets.right - (window.width - location[0] - width)),
            max(0, insets.bottom - (window.height - location[1] - height)),
        )
    }

}

class LoaderOverlayLayout(context: Context) : FrameLayout(context) {
    var blocksTouches = false
    var loaderOnlyTouches = false
    var hitViews: List<View> = emptyList()

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (blocksTouches) return true
        if (loaderOnlyTouches && hitViews.any { event.isInside(it) }) {
            return super.dispatchTouchEvent(event)
        }
        return false
    }
}

class NativeLoaderGraphicView(context: Context, private val item: LoaderItem) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val startTime = System.currentTimeMillis()
    private val tick = object : Runnable {
        override fun run() {
            invalidate()
            postOnAnimation(this)
        }
    }

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!shouldPauseMotion()) {
            postOnAnimation(tick)
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val time = animationTime()
        when (item.style) {
            "chrome" -> drawChrome(canvas, time)
            "orbit" -> drawOrbit(canvas, time)
            "ring" -> drawRing(canvas, time)
            "pulse" -> drawPulse(canvas, time)
            "dots" -> drawDots(canvas, time)
            "bars" -> drawBars(canvas, time)
            "wave" -> drawWave(canvas, time)
            "halo" -> drawHalo(canvas, time)
            else -> drawSiri(canvas, time)
        }
    }

    private fun drawChrome(canvas: Canvas, time: Double) {
        val thickness = max(2f, min(height.toFloat(), item.thicknessPx(context)))
        val top = (height - thickness) / 2f
        val track = RectF(0f, top, width.toFloat(), top + thickness)
        paint.maskFilter = null
        paint.shader = null
        paint.color = withAlpha(item.colors[0], 46)
        canvas.drawRoundRect(track, thickness / 2f, thickness / 2f, paint)

        val progress = item.progress
        val segmentWidth = if (progress != null) {
            width * progress.toFloat()
        } else {
            max(width * 0.42f, thickness * 12f)
        }
        if (segmentWidth <= 0f) return

        val left = if (progress != null) {
            0f
        } else {
            val phase = (time % 1.0).toFloat()
            -segmentWidth + (width + segmentWidth * 2f) * phase
        }
        val bar = RectF(left, top, left + segmentWidth, top + thickness)
        paint.maskFilter = BlurMaskFilter(thickness * 1.5f, BlurMaskFilter.Blur.NORMAL)
        paint.shader = null
        paint.color = withAlpha(item.colors[1], 70)
        canvas.drawRoundRect(
            RectF(bar.left - thickness * 2f, bar.top - thickness, bar.right + thickness * 2f, bar.bottom + thickness),
            thickness,
            thickness,
            paint,
        )
        paint.maskFilter = null
        paint.shader = LinearGradient(left, top, left + segmentWidth, top, item.colors, null, Shader.TileMode.CLAMP)
        canvas.drawRoundRect(bar, thickness / 2f, thickness / 2f, paint)
        paint.shader = null
    }

    private fun drawSiri(canvas: Canvas, time: Double) {
        val radius = min(width, height) * 0.28f
        val centerX = width / 2f
        val centerY = height / 2f
        paint.maskFilter = BlurMaskFilter(width * 0.045f, BlurMaskFilter.Blur.NORMAL)
        repeat(4) { index ->
            val angle = time * 1.8 + index * PI / 2
            val scale = 0.76f + 0.2f * sin(angle + index).toFloat()
            paint.color = item.colors[index % item.colors.size]
            paint.alpha = 180
            canvas.drawCircle(
                centerX + cos(angle).toFloat() * width * 0.1f,
                centerY + sin(angle * 1.1).toFloat() * height * 0.1f,
                radius * scale,
                paint,
            )
        }
        paint.maskFilter = null
        strokePaint.strokeWidth = item.thicknessPx(context)
        strokePaint.color = Color.argb(44, 255, 255, 255)
        canvas.drawCircle(centerX, centerY, min(width, height) * 0.36f, strokePaint)
    }

    private fun drawOrbit(canvas: Canvas, time: Double) {
        val centerX = width / 2f
        val centerY = height / 2f
        val orbit = min(width, height) * 0.35f
        strokePaint.strokeWidth = item.thicknessPx(context)
        strokePaint.color = withAlpha(item.colors[0], 42)
        canvas.drawCircle(centerX, centerY, orbit, strokePaint)
        paint.maskFilter = null
        repeat(6) { index ->
            val angle = time * 2.4 + index * PI / 3
            paint.color = item.colors[index % item.colors.size]
            paint.alpha = (90 + 165 * (index + 1) / 6)
            canvas.drawCircle(centerX + cos(angle).toFloat() * orbit, centerY + sin(angle).toFloat() * orbit, width * 0.055f, paint)
        }
    }

    private fun drawRing(canvas: Canvas, time: Double) {
        val inset = item.thicknessPx(context)
        val rect = RectF(inset, inset, width - inset, height - inset)
        strokePaint.strokeWidth = item.thicknessPx(context)
        strokePaint.color = withAlpha(item.colors[0], 36)
        canvas.drawOval(rect, strokePaint)
        strokePaint.shader = SweepGradient(width / 2f, height / 2f, item.colors, null)
        val sweep = ((item.progress ?: 0.72) * 360).toFloat()
        val start = if (item.progress == null) (time * 180).toFloat() else -90f
        canvas.drawArc(rect, start, sweep, false, strokePaint)
        strokePaint.shader = null
    }

    private fun drawPulse(canvas: Canvas, time: Double) {
        strokePaint.strokeWidth = item.thicknessPx(context)
        val centerX = width / 2f
        val centerY = height / 2f
        repeat(4) { index ->
            val phase = ((time / 1.35 + index * 0.18) % 1).toFloat()
            strokePaint.color = withAlpha(item.colors[index % item.colors.size], ((1 - phase) * 255).toInt())
            canvas.drawCircle(centerX, centerY, width * (0.09f + phase * 0.46f), strokePaint)
        }
    }

    private fun drawDots(canvas: Canvas, time: Double) {
        val radius = width * 0.085f
        val gap = width * 0.14f
        val start = width / 2f - gap
        repeat(3) { index ->
            val signal = sin(time * 4 + index * 0.8).toFloat()
            paint.color = item.colors[index % item.colors.size]
            paint.alpha = (140 + 115 * ((signal + 1) / 2)).toInt()
            canvas.drawCircle(start + index * gap, height / 2f + signal * height * 0.12f, radius, paint)
        }
    }

    private fun drawBars(canvas: Canvas, time: Double) {
        val barWidth = width * 0.09f
        val gap = width * 0.06f
        val total = barWidth * 5 + gap * 4
        var left = width / 2f - total / 2f
        repeat(5) { index ->
            val scale = 0.35f + 0.65f * ((sin(time * 4.2 + index * 0.72) + 1) / 2).toFloat()
            paint.color = item.colors[index % item.colors.size]
            paint.alpha = 235
            val barHeight = height * 0.62f * scale
            canvas.drawRoundRect(RectF(left, height / 2f - barHeight / 2f, left + barWidth, height / 2f + barHeight / 2f), barWidth, barWidth, paint)
            left += barWidth + gap
        }
    }

    private fun drawWave(canvas: Canvas, time: Double) {
        strokePaint.strokeWidth = item.thicknessPx(context)
        strokePaint.shader = SweepGradient(width / 2f, height / 2f, item.colors, null)
        val path = android.graphics.Path()
        val midY = height / 2f
        var x = 0f
        while (x <= width) {
            val progress = x / width
            val y = midY + sin(progress * PI * 2 + time * 3.2).toFloat() * height * 0.18f
            if (x == 0f) path.moveTo(x, y) else path.lineTo(x, y)
            x += 2f
        }
        canvas.drawPath(path, strokePaint)
        strokePaint.shader = null
    }

    private fun drawHalo(canvas: Canvas, time: Double) {
        val centerX = width / 2f
        val centerY = height / 2f
        paint.shader = SweepGradient(centerX, centerY, item.colors, null)
        paint.maskFilter = BlurMaskFilter(width * 0.08f, BlurMaskFilter.Blur.NORMAL)
        canvas.save()
        canvas.rotate((time * 120).toFloat(), centerX, centerY)
        canvas.drawCircle(centerX, centerY, width * 0.38f, paint)
        canvas.restore()
        paint.shader = null
        paint.maskFilter = null
        paint.color = Color.argb(118, 0, 0, 0)
        canvas.drawCircle(centerX, centerY, width * 0.28f, paint)
    }

    private fun animationTime(): Double {
        if (shouldPauseMotion()) return 0.0
        val scale = if (shouldSlowMotion()) 0.35 else 1.0
        return ((System.currentTimeMillis() - startTime).toDouble() / item.duration) * item.speed * scale
    }

    private fun shouldPauseMotion(): Boolean {
        val animatorsEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ValueAnimator.areAnimatorsEnabled()
        } else {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
        }
        return item.reducedMotion == "pause" || (item.reducedMotion == "system" && !animatorsEnabled)
    }

    private fun shouldSlowMotion(): Boolean {
        if (item.reducedMotion == "slow") return true
        if (item.reducedMotion != "system") return false
        val durationScale = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        return durationScale > 1f
    }
}

class AroundLoaderView(context: Context, private val item: LoaderItem) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val startTime = System.currentTimeMillis()
    private val tick = object : Runnable {
        override fun run() {
            invalidate()
            postOnAnimation(this)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!nativeLoaderShouldPauseMotion(context, item)) {
            postOnAnimation(tick)
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    private fun animationTime(): Double {
        if (nativeLoaderShouldPauseMotion(context, item)) return 0.0
        val scale = if (nativeLoaderShouldSlowMotion(context, item)) 0.35 else 1.0
        return ((System.currentTimeMillis() - startTime).toDouble() / item.duration) * item.speed * scale
    }

    override fun onDraw(canvas: Canvas) {
        val thickness = item.thicknessPx(context)
        val rect = RectF(thickness, thickness, width - thickness, height - thickness)
        paint.strokeWidth = thickness
        paint.color = withAlpha(Color.WHITE, 24)
        canvas.drawRect(rect, paint)
        paint.shader = SweepGradient(width / 2f, height / 2f, item.colors, null)
        canvas.save()
        canvas.rotate((animationTime() * 140).toFloat(), width / 2f, height / 2f)
        canvas.drawArc(rect, -90f, 130f, false, paint)
        canvas.restore()
        paint.shader = null
    }
}

class SiriV2AroundLoaderView(context: Context, private val item: LoaderItem) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val edgePath = Path()
    private val shaderMatrix = Matrix()
    private val startTime = System.currentTimeMillis()
    private val tick = object : Runnable {
        override fun run() {
            invalidate()
            postOnAnimation(this)
        }
    }

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!nativeLoaderShouldPauseMotion(context, item)) {
            postOnAnimation(tick)
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val time = animationTime()
        val thickness = max(item.thicknessPx(context), 4f)
        val centerX = width / 2f
        val centerY = height / 2f
        val radius = min(width, height) * 0.075f
        val crispWidth = max(thickness * 1.15f, 8f)
        val glowWidth = max(thickness * 3.6f, 28f)
        val colors = item.colors + item.colors.first()
        val gradient = SweepGradient(centerX, centerY, colors, null)
        shaderMatrix.setRotate((time * 360).toFloat(), centerX, centerY)
        gradient.setLocalMatrix(shaderMatrix)

        buildEdgePath(glowWidth, radius + glowWidth * 0.35f, time, 0.0f)
        paint.shader = null
        paint.color = withAlpha(Color.WHITE, 18)
        paint.maskFilter = BlurMaskFilter(thickness * 2.1f, BlurMaskFilter.Blur.NORMAL)
        canvas.drawPath(edgePath, paint)

        paint.shader = gradient
        paint.maskFilter = BlurMaskFilter(thickness * 2.6f, BlurMaskFilter.Blur.NORMAL)
        canvas.drawPath(edgePath, paint)

        buildEdgePath(crispWidth, radius, time, thickness * 0.22f)
        paint.maskFilter = null
        paint.shader = gradient
        canvas.drawPath(edgePath, paint)
    }

    private fun buildEdgePath(edgeWidth: Float, radius: Float, time: Double, wobble: Float) {
        val phase = (time * PI * 2).toFloat()
        val topInset = wobble * (0.55f + 0.45f * sin(phase + 0.2f))
        val rightInset = wobble * (0.55f + 0.45f * sin(phase + 1.6f))
        val bottomInset = wobble * (0.55f + 0.45f * sin(phase + 3.0f))
        val leftInset = wobble * (0.55f + 0.45f * sin(phase + 4.4f))
        val outer = RectF(-edgeWidth * 0.3f, -edgeWidth * 0.3f, width + edgeWidth * 0.3f, height + edgeWidth * 0.3f)
        val inner = RectF(
            edgeWidth + leftInset,
            edgeWidth + topInset,
            width - edgeWidth - rightInset,
            height - edgeWidth - bottomInset,
        )

        edgePath.reset()
        edgePath.fillType = Path.FillType.EVEN_ODD
        edgePath.addRoundRect(outer, radius + edgeWidth, radius + edgeWidth, Path.Direction.CW)
        edgePath.addRoundRect(inner, max(0f, radius - edgeWidth), max(0f, radius - edgeWidth), Path.Direction.CW)
    }

    private fun animationTime(): Double {
        if (nativeLoaderShouldPauseMotion(context, item)) return 0.0
        val durationScale = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        val scale = if (item.reducedMotion == "slow" || (item.reducedMotion == "system" && durationScale > 1f)) 0.35 else 1.0
        return ((System.currentTimeMillis() - startTime).toDouble() / item.duration) * item.speed * scale
    }
}

data class LoaderItem(val rawOptions: Map<String, Any?>) {
    val id: String = rawOptions["id"] as? String ?: "loader-${UUID.randomUUID()}"
    val style: String = rawOptions["style"] as? String ?: "siri"
    val placement: String = rawOptions["placement"] as? String ?: "center"
    val interactionMode: String = rawOptions["interactionMode"] as? String ?: if (rawOptions["scrimColor"] == null) "passThrough" else "block"
    val reducedMotion: String = rawOptions["reducedMotion"] as? String ?: "system"
    val message: String = rawOptions["message"] as? String ?: ""
    val size: Double = number(rawOptions["size"]) ?: 96.0
    val thickness: Double = number(rawOptions["thickness"]) ?: 5.0
    val duration: Double = number(rawOptions["duration"]) ?: defaultDuration(style)
    val speed: Double = max(0.1, number(rawOptions["speed"]) ?: 1.0)
    val progress: Double? = number(rawOptions["progress"])?.coerceIn(0.0, 1.0)
    val colors: IntArray = parseColors(rawOptions["colors"] as? List<*>)
    val backgroundColor: Int? = parseColor(rawOptions["backgroundColor"])
    val scrimColor: Int? = parseColor(rawOptions["scrimColor"])
    val cornerRadius: Double = number(rawOptions["cornerRadius"]) ?: 24.0
    val autoHide: Double? = number(rawOptions["autoHide"])
    val minVisibleDuration: Double = clampTiming(number(rawOptions["minVisibleDuration"]))
    val accessibilityLabel: String? = rawOptions["accessibilityLabel"] as? String

    /** Label spoken by TalkBack: `accessibilityLabel`, then `message`, then "Loading". */
    val spokenLabel: String
        get() = accessibilityLabel?.takeIf { it.isNotBlank() } ?: message.ifBlank { "Loading" }
    val frame: LoaderFrame? = (rawOptions["frame"] as? Map<*, *>)?.toStringMap()?.let { LoaderFrame.from(it) }
    val asset: LoaderAsset? = (rawOptions["asset"] as? Map<*, *>)?.toStringMap()?.let { LoaderAsset.from(it, if (style == "image") "image" else "lottie") }

    fun thicknessPx(context: Context): Float = thickness.toPx(context).toFloat()
}

data class LoaderAsset(
    val source: String,
    val type: String,
    val loop: Boolean,
    val speed: Double,
    val autoPlay: Boolean,
) {
    companion object {
        fun from(options: Map<String, Any?>, fallbackType: String): LoaderAsset? {
            val source = options["source"] as? String ?: return null
            return LoaderAsset(
                source = source,
                type = options["type"] as? String ?: fallbackType,
                loop = bool(options["loop"]) ?: true,
                speed = number(options["speed"]) ?: 1.0,
                autoPlay = bool(options["autoPlay"]) ?: true,
            )
        }
    }
}

data class LoaderFrame(val x: Double, val y: Double, val width: Double, val height: Double) {
    companion object {
        fun from(options: Map<String, Any?>): LoaderFrame? {
            return LoaderFrame(
                x = number(options["x"]) ?: return null,
                y = number(options["y"]) ?: return null,
                width = number(options["width"]) ?: return null,
                height = number(options["height"]) ?: return null,
            )
        }
    }
}

data class Insets(val top: Int, val right: Int, val bottom: Int, val left: Int) {
    companion object {
        fun from(options: Map<String, Any?>?, context: Context): Insets {
            return Insets(
                top = number(options?.get("top"))?.toPx(context) ?: 0,
                right = number(options?.get("right"))?.toPx(context) ?: 0,
                bottom = number(options?.get("bottom"))?.toPx(context) ?: 0,
                left = number(options?.get("left"))?.toPx(context) ?: 0,
            )
        }
    }
}

data class WebViewSnapshot(
    val width: Int,
    val height: Int,
    val leftMargin: Int,
    val topMargin: Int,
    val rightMargin: Int,
    val bottomMargin: Int,
    val paddingLeft: Int,
    val paddingTop: Int,
    val paddingRight: Int,
    val paddingBottom: Int,
) {
    constructor(view: View) : this(
        width = view.layoutParams.width,
        height = view.layoutParams.height,
        leftMargin = (view.layoutParams as? ViewGroup.MarginLayoutParams)?.leftMargin ?: 0,
        topMargin = (view.layoutParams as? ViewGroup.MarginLayoutParams)?.topMargin ?: 0,
        rightMargin = (view.layoutParams as? ViewGroup.MarginLayoutParams)?.rightMargin ?: 0,
        bottomMargin = (view.layoutParams as? ViewGroup.MarginLayoutParams)?.bottomMargin ?: 0,
        paddingLeft = view.paddingLeft,
        paddingTop = view.paddingTop,
        paddingRight = view.paddingRight,
        paddingBottom = view.paddingBottom,
    )

    fun restore(view: View) {
        val params = view.layoutParams
        params.width = width
        params.height = height
        if (params is ViewGroup.MarginLayoutParams) {
            params.setMargins(leftMargin, topMargin, rightMargin, bottomMargin)
        }
        view.layoutParams = params
        view.setPadding(paddingLeft, paddingTop, paddingRight, paddingBottom)
        view.requestLayout()
    }
}

fun Map<*, *>.toStringMap(): Map<String, Any?> = entries.associate { it.key.toString() to it.value }

private fun parseColors(values: List<*>?): IntArray {
    val parsed = values?.mapNotNull { parseColor(it) }.orEmpty()
    return if (parsed.isNotEmpty()) {
        parsed.toIntArray()
    } else {
        intArrayOf(
            Color.rgb(113, 246, 255),
            Color.rgb(139, 92, 246),
            Color.rgb(255, 78, 205),
            Color.rgb(255, 247, 173),
        )
    }
}

private fun parseColor(value: Any?): Int? {
    val color = value as? String ?: return null
    return try {
        when {
            color.startsWith("rgba(", ignoreCase = true) -> parseRgba(color)
            color.startsWith("rgb(", ignoreCase = true) -> parseRgb(color)
            else -> Color.parseColor(color)
        }
    } catch (_: IllegalArgumentException) {
        null
    }
}

private fun parseRgb(value: String): Int {
    val parts = value.substringAfter("(").substringBeforeLast(")").split(",").map { it.trim().toInt() }
    return Color.rgb(parts[0], parts[1], parts[2])
}

private fun parseRgba(value: String): Int {
    val parts = value.substringAfter("(").substringBeforeLast(")").split(",").map { it.trim() }
    return Color.argb((parts[3].toFloat() * 255).toInt().coerceIn(0, 255), parts[0].toInt(), parts[1].toInt(), parts[2].toInt())
}

private fun defaultDuration(style: String): Double = when (style) {
    "siri" -> 1500.0
    "siri-v2" -> 1600.0
    "chrome" -> 1200.0
    "pulse" -> 1350.0
    "dots", "bars" -> 780.0
    else -> 1100.0
}

private fun nativeLoaderShouldPauseMotion(context: Context, item: LoaderItem): Boolean {
    val animatorsEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ValueAnimator.areAnimatorsEnabled()
    } else {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
    return item.reducedMotion == "pause" || (item.reducedMotion == "system" && !animatorsEnabled)
}

/** `showDelay` / `minVisibleDuration` are clamped to 0..600000 ms (10 minutes). */
internal fun clampTiming(value: Double?): Double = (value ?: 0.0).coerceIn(0.0, 600_000.0)

private fun nativeLoaderShouldSlowMotion(context: Context, item: LoaderItem): Boolean {
    if (item.reducedMotion == "slow") return true
    if (item.reducedMotion != "system") return false
    return Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 1f
}

private fun number(value: Any?): Double? {
    return when (value) {
        is Number -> value.toDouble()
        is String -> value.toDoubleOrNull()
        else -> null
    }
}

private fun bool(value: Any?): Boolean? {
    return when (value) {
        is Boolean -> value
        is Number -> value.toInt() != 0
        is String -> value.equals("true", ignoreCase = true)
        else -> null
    }
}

private fun Number.toPx(context: Context): Int = (toDouble() * context.resources.displayMetrics.density).toInt()

private fun withAlpha(color: Int, alpha: Int): Int = Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

private fun dataFromDataUrl(source: String): ByteArray? {
    val payload = source.substringAfter(",", "")
    if (payload.isEmpty()) return null
    return try {
        if (source.substringBefore(",", "").contains(";base64", ignoreCase = true)) {
            Base64.decode(payload, Base64.DEFAULT)
        } else {
            URLDecoder.decode(payload, Charsets.UTF_8.name()).toByteArray(Charsets.UTF_8)
        }
    } catch (_: IllegalArgumentException) {
        null
    }
}

private fun MotionEvent.isInside(view: View): Boolean {
    val location = IntArray(2)
    view.getLocationOnScreen(location)
    val x = rawX.toInt()
    val y = rawY.toInt()
    return x >= location[0] && x <= location[0] + view.width && y >= location[1] && y <= location[1] + view.height
}
