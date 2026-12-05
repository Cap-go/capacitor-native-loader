import Foundation
import SwiftUI
import UIKit
import WebKit
import Lottie

// swiftlint:disable file_length
@objc public class NativeLoader: NSObject {
    @objc public static let shared = NativeLoader()

    private var overlayWindow: NativeLoaderWindow?
    private var hostingController: UIHostingController<NativeLoaderRootView>?
    private var defaults: [String: Any] = [:]
    private var timers: [String: Timer] = [:]
    private weak var webView: UIView?
    private var originalWebViewFrame: CGRect?
    private var originalScrollInsets: UIEdgeInsets?
    private var originalVerticalScrollIndicatorInsets: UIEdgeInsets?
    private var originalHorizontalScrollIndicatorInsets: UIEdgeInsets?
    private var shouldRestoreWebViewOnHide = true
    /// Whether the WebView filled its superview before the loader resized it.
    /// Restoring then tracks the superview's current bounds instead of a frame
    /// captured before a fold, unfold or rotation.
    private var originalWebViewFillsSuperview = false
    /// Resize layout currently applied to the WebView. UIKit resets the frame of a
    /// view controller's root view on every window layout (key window changes,
    /// fold, unfold, rotation), so the layout is re-applied whenever it drifts.
    private var activeWebViewLayout: [String: Any]?
    /// WebView the active layout belongs to. A later `show` may retarget
    /// `webView`, so reapplication stays bound to the view that is observed.
    private weak var observedWebView: UIView?
    private var webViewLayoutObservers: [NSKeyValueObservation] = []
    private var isApplyingWebViewLayout = false
    /// Loaders waiting for `showDelay`, in call order.
    private var pendingShows: [String: PendingShow] = [:]
    private var pendingOrder: [String] = []
    /// Hides deferred until `minVisibleDuration` has passed.
    private var deferredHides: [String: DispatchWorkItem] = [:]
    /// Removals scheduled after the exit animation.
    private var pendingRemovals: [String: DispatchWorkItem] = [:]
    /// Monotonic presentation time (`DispatchTime.uptimeNanoseconds`), immune to wall-clock changes.
    private var shownAt: [String: UInt64] = [:]

    private struct PendingShow {
        let options: [String: Any]
        /// WebView captured with the show, so a later call cannot retarget its layout.
        let webView: UIView?
        let work: DispatchWorkItem
    }

    @objc public func getPluginVersion() -> String {
        return "native"
    }

    public func configure(defaults: [String: Any]) {
        onMain {
            self.defaults.merge(defaults) { _, new in new }
        }
    }

    @discardableResult
    public func show(options: [String: Any] = [:], webView: UIView? = nil) -> String {
        return onMainSync {
            var merged = self.defaults.merging(options) { _, new in new }
            let id = merged["id"] as? String ?? "loader-\(UUID().uuidString)"
            merged["id"] = id
            self.webView = webView ?? self.webView

            if let pending = self.pendingShows[id] {
                // Still waiting for `showDelay`: keep the timer, refresh the options.
                self.pendingShows[id] = PendingShow(
                    options: pending.options.merging(merged) { _, new in new },
                    webView: webView ?? pending.webView,
                    work: pending.work
                )
                return id
            }

            let isVisible = self.overlayWindow?.items.contains { $0.id == id } ?? false
            let delay = clampTiming(number(merged["showDelay"]))
            if delay > 0 && !isVisible {
                let work = DispatchWorkItem { [weak self] in
                    guard let self, let pending = self.pendingShows.removeValue(forKey: id) else { return }
                    self.pendingOrder.removeAll { $0 == id }
                    self.present(options: pending.options, webView: pending.webView)
                }
                self.pendingShows[id] = PendingShow(options: merged, webView: self.webView, work: work)
                self.pendingOrder.append(id)
                DispatchQueue.main.asyncAfter(deadline: .now() + delay / 1000, execute: work)
                return id
            }

            self.present(options: merged, webView: self.webView)
            return id
        }
    }

    public func update(options: [String: Any]) {
        onMain {
            guard let id = options["id"] as? String else { return }
            if let pending = self.pendingShows[id] {
                self.pendingShows[id] = PendingShow(
                    options: pending.options.merging(options) { _, new in new },
                    webView: pending.webView,
                    work: pending.work
                )
                return
            }
            guard let window = self.overlayWindow else { return }
            guard let index = window.items.firstIndex(where: { $0.id == id }) else { return }

            let current = window.items[index]
            let item = NativeLoaderItem(options: current.rawOptions.merging(options) { _, new in new })
            var nextItems = window.items
            nextItems[index] = item
            window.items = nextItems
            window.blocksTouches = nextItems.contains { $0.interactionMode == .block }
            window.loaderOnlyTouches = nextItems.contains { $0.interactionMode == .loaderOnly }
            self.refreshOverlayView()
            self.syncTouchRouting(for: window)

            self.scheduleAutoHide(for: item)
        }
    }

    public func setProgress(id: String?, progress: Double) {
        onMain {
            let clamped = max(0, min(1, progress))
            if let id, let pending = self.pendingShows[id] {
                var options = pending.options
                options["progress"] = clamped
                self.pendingShows[id] = PendingShow(options: options, webView: pending.webView, work: pending.work)
                return
            }
            guard let window = self.overlayWindow else { return }
            let targetId = id ?? window.items.last?.id
            guard let targetId, let index = window.items.firstIndex(where: { $0.id == targetId }) else { return }

            var options = window.items[index].rawOptions
            options["progress"] = clamped
            var nextItems = window.items
            nextItems[index] = NativeLoaderItem(options: options)
            window.items = nextItems
            self.refreshOverlayView()
        }
    }

    public func hide(id: String? = nil, animated: Bool = true, restoreWebView: Bool = true) {
        onMain {
            let targetId = id ?? self.overlayWindow?.items.last?.id ?? self.pendingOrder.last
            guard let targetId else { return }
            self.hideItem(id: targetId, animated: animated, restoreWebView: restoreWebView)
        }
    }

    public func hideAll(animated: Bool = true, restoreWebView: Bool = true) {
        onMain {
            for id in self.pendingOrder {
                self.cancelPendingShow(id: id)
            }
            let ids = self.overlayWindow?.items.map(\.id) ?? []
            for id in ids {
                self.hideItem(id: id, animated: animated, restoreWebView: restoreWebView)
            }
        }
    }

    public func getState() -> (Bool, [String]) {
        return onMainSync {
            let ids = self.overlayWindow?.items.map(\.id) ?? []
            return (!ids.isEmpty, ids)
        }
    }

    private func ensureOverlayWindow() -> NativeLoaderWindow {
        if let overlayWindow {
            return overlayWindow
        }

        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive })
            ?? scenes.first(where: { $0.activationState == .foregroundInactive })
            ?? scenes.first else {
            let fallback = NativeLoaderWindow(frame: UIScreen.main.bounds)
            overlayWindow = fallback
            return fallback
        }

        let window = NativeLoaderWindow(windowScene: scene)
        window.windowLevel = .alert + 2
        window.backgroundColor = .clear
        window.isOpaque = false
        window.isHidden = true
        window.tag = 1017

        let hosting = UIHostingController(rootView: NativeLoaderRootView(window: window))
        hosting.view.backgroundColor = .clear
        hosting.view.isOpaque = false
        window.rootViewController = hosting

        overlayWindow = window
        hostingController = hosting
        return window
    }

    private func refreshOverlayView() {
        guard let window = overlayWindow else { return }
        hostingController?.rootView = NativeLoaderRootView(window: window)
    }

    private func syncTouchRouting(for window: NativeLoaderWindow) {
        // A blocking loader is modal for VoiceOver too, so the app content
        // behind it cannot be focused or activated.
        hostingController?.view.accessibilityViewIsModal = window.blocksTouches
        guard !window.items.isEmpty else { return }
        window.makeKeyAndVisible()
        if window.blocksTouches || window.loaderOnlyTouches {
            return
        } else {
            restoreKeyWindow()
        }
    }

    private func scheduleAutoHide(for item: NativeLoaderItem) {
        timers[item.id]?.invalidate()
        timers[item.id] = nil

        guard let autoHide = item.autoHide, autoHide > 0 else { return }
        let timer = Timer(timeInterval: autoHide / 1000, repeats: false) { [weak self] _ in
            self?.hide(id: item.id)
        }
        RunLoop.main.add(timer, forMode: .common)
        timers[item.id] = timer
    }

    private func restoreKeyWindow() {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first { $0.tag != 1017 && !$0.isHidden }?
            .makeKey()
    }

    private func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.async(execute: work)
        }
    }

    private func onMainSync<T>(_ work: () -> T) -> T {
        if Thread.isMainThread {
            return work()
        }

        var result: T?
        DispatchQueue.main.sync {
            result = work()
        }
        guard let result else {
            fatalError("NativeLoader main-thread sync returned no result")
        }
        return result
    }
}

// MARK: - WebView layout

extension NativeLoader {
    public func setWebViewLayout(options: [String: Any], webView: UIView? = nil) {
        onMain {
            let target = webView ?? self.webView
            guard let target else { return }
            self.webView = target

            let mode = (options["mode"] as? String) ?? "none"
            guard mode != "none" else { return }

            if self.originalWebViewFrame == nil {
                self.originalWebViewFrame = target.frame
                self.originalWebViewFillsSuperview = target.superview.map { target.frame == $0.bounds } ?? false
            }

            let animated = bool(options["animated"]) ?? true
            if webViewLayoutFrame(for: options, target: target) != nil {
                self.observeWebViewLayout(target)
                self.activeWebViewLayout = options
            } else {
                // An inset-only layout supersedes a previous resize: stop re-applying
                // the old frame on later fold, unfold or rotation relayouts.
                self.stopObservingWebViewLayout()
            }
            let applyFrame = {
                if let frame = webViewLayoutFrame(for: options, target: target) {
                    self.isApplyingWebViewLayout = true
                    target.frame = frame
                    self.isApplyingWebViewLayout = false
                }

                if mode == "inset", let scrollView = (target as? WKWebView)?.scrollView {
                    if self.originalScrollInsets == nil {
                        self.originalScrollInsets = scrollView.contentInset
                        self.originalVerticalScrollIndicatorInsets = scrollView.verticalScrollIndicatorInsets
                        self.originalHorizontalScrollIndicatorInsets = scrollView.horizontalScrollIndicatorInsets
                    }
                    let inset = insets(from: options["insets"] as? [String: Any])
                    scrollView.contentInset = inset
                    scrollView.verticalScrollIndicatorInsets = inset
                    scrollView.horizontalScrollIndicatorInsets = inset
                }
            }

            if animated {
                UIView.animate(withDuration: 0.18, delay: 0, options: [.curveEaseOut, .allowUserInteraction], animations: applyFrame)
            } else {
                applyFrame()
            }
        }
    }

    public func resetWebViewLayout(animated: Bool = true) {
        onMain {
            guard let target = self.webView else { return }
            self.stopObservingWebViewLayout()
            let restoredFrame: CGRect?
            if self.originalWebViewFillsSuperview, let superview = target.superview {
                // Follow the current window size: the captured frame is stale after a fold or rotation.
                restoredFrame = superview.bounds
            } else {
                restoredFrame = self.originalWebViewFrame
            }
            let applyFrame = {
                if let restoredFrame {
                    target.frame = restoredFrame
                }
                if let scrollView = (target as? WKWebView)?.scrollView {
                    if let contentInset = self.originalScrollInsets {
                        scrollView.contentInset = contentInset
                    }
                    if let verticalIndicatorInsets = self.originalVerticalScrollIndicatorInsets {
                        scrollView.verticalScrollIndicatorInsets = verticalIndicatorInsets
                    }
                    if let horizontalIndicatorInsets = self.originalHorizontalScrollIndicatorInsets {
                        scrollView.horizontalScrollIndicatorInsets = horizontalIndicatorInsets
                    }
                }
            }

            if animated {
                UIView.animate(withDuration: 0.18, delay: 0, options: [.curveEaseOut, .allowUserInteraction], animations: applyFrame)
            } else {
                applyFrame()
            }

            self.originalWebViewFrame = nil
            self.originalWebViewFillsSuperview = false
            self.originalScrollInsets = nil
            self.originalVerticalScrollIndicatorInsets = nil
            self.originalHorizontalScrollIndicatorInsets = nil
        }
    }

    private func observeWebViewLayout(_ target: UIView) {
        stopObservingWebViewLayout()
        let handler: (Any, Any) -> Void = { [weak self] _, _ in
            self?.reapplyWebViewLayout()
        }
        var observers = [
            target.layer.observe(\.bounds, changeHandler: handler),
            target.layer.observe(\.position, changeHandler: handler)
        ]
        if let superview = target.superview {
            observers.append(superview.layer.observe(\.bounds, changeHandler: handler))
        }
        webViewLayoutObservers = observers
        observedWebView = target
    }

    /// Whether a `resize` (or explicit `frame`) WebView layout is being kept applied.
    var isTrackingWebViewLayout: Bool {
        activeWebViewLayout != nil
    }

    private func stopObservingWebViewLayout() {
        webViewLayoutObservers.forEach { $0.invalidate() }
        webViewLayoutObservers = []
        activeWebViewLayout = nil
        observedWebView = nil
    }

    /// Puts the resize layout back after UIKit relaid out the WebView, for
    /// example when the window changes size on a fold, unfold or rotation.
    private func reapplyWebViewLayout() {
        onMain {
            guard !self.isApplyingWebViewLayout,
                  let options = self.activeWebViewLayout,
                  let target = self.observedWebView,
                  let frame = webViewLayoutFrame(for: options, target: target),
                  target.frame != frame else { return }
            self.isApplyingWebViewLayout = true
            target.frame = frame
            self.isApplyingWebViewLayout = false
        }
    }
}

// MARK: - Show delay, minimum visible time and dismissal

extension NativeLoader {
    private func present(options: [String: Any], webView targetWebView: UIView?) {
        let item = NativeLoaderItem(options: options)

        if let webViewOptions = options["webView"] as? [String: Any] {
            shouldRestoreWebViewOnHide = bool(webViewOptions["restoreOnHide"]) ?? true
            setWebViewLayout(options: webViewOptions, webView: targetWebView)
        }

        let window = ensureOverlayWindow()
        // Showing again retargets a loader that is waiting to hide or fading out.
        cancelPendingHide(id: item.id, in: window)
        let wasVisible = window.items.contains { $0.id == item.id }
        var nextItems = window.items.filter { $0.id != item.id }
        nextItems.append(item)
        window.items = nextItems
        window.blocksTouches = nextItems.contains { $0.interactionMode == .block }
        window.loaderOnlyTouches = nextItems.contains { $0.interactionMode == .loaderOnly }
        window.isHidden = false
        if !wasVisible {
            shownAt[item.id] = DispatchTime.now().uptimeNanoseconds
        }
        refreshOverlayView()
        syncTouchRouting(for: window)

        scheduleAutoHide(for: item)

        if !wasVisible {
            if item.interactionMode == .block {
                // Move VoiceOver focus into the modal loader and speak its label.
                UIAccessibility.post(notification: .screenChanged, argument: item.spokenLabel)
            } else {
                UIAccessibility.post(notification: .announcement, argument: item.spokenLabel)
            }
        }
    }

    private func hideItem(id targetId: String, animated: Bool, restoreWebView: Bool) {
        if pendingShows[targetId] != nil {
            // Hidden before `showDelay` elapsed: it never appears.
            cancelPendingShow(id: targetId)
            return
        }

        guard let window = overlayWindow,
              let item = window.items.first(where: { $0.id == targetId }) else { return }
        // Already waiting for `minVisibleDuration` or fading out.
        guard deferredHides[targetId] == nil, pendingRemovals[targetId] == nil else { return }

        timers[targetId]?.invalidate()
        timers[targetId] = nil

        let now = DispatchTime.now().uptimeNanoseconds
        let shown = shownAt[targetId] ?? now
        let elapsed = Double(now >= shown ? now - shown : 0) / 1_000_000
        if item.minVisibleDuration > 0 && item.minVisibleDuration > elapsed {
            let work = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.deferredHides[targetId] = nil
                self.dismiss(id: targetId, animated: animated, restoreWebView: restoreWebView)
            }
            deferredHides[targetId] = work
            DispatchQueue.main.asyncAfter(deadline: .now() + (item.minVisibleDuration - elapsed) / 1000, execute: work)
            return
        }

        dismiss(id: targetId, animated: animated, restoreWebView: restoreWebView)
    }

    private func dismiss(id targetId: String, animated: Bool, restoreWebView: Bool) {
        guard let window = overlayWindow else { return }
        let wasBlocking = window.blocksTouches

        let remove = { [weak self] in
            guard let self else { return }
            self.pendingRemovals[targetId] = nil
            self.shownAt[targetId] = nil
            window.leavingIds.remove(targetId)
            window.items.removeAll { $0.id == targetId }
            window.blocksTouches = window.items.contains { $0.interactionMode == .block }
            window.loaderOnlyTouches = window.items.contains { $0.interactionMode == .loaderOnly }
            self.refreshOverlayView()
            if window.items.isEmpty {
                self.hostingController?.view.accessibilityViewIsModal = false
                window.resignKey()
                window.isHidden = true
                self.restoreKeyWindow()
                if restoreWebView && self.shouldRestoreWebViewOnHide {
                    self.resetWebViewLayout(animated: animated)
                }
            } else {
                self.syncTouchRouting(for: window)
            }
            if wasBlocking && !window.blocksTouches {
                // Hand VoiceOver focus back to the app content.
                UIAccessibility.post(notification: .screenChanged, argument: nil)
            }
        }

        if animated {
            window.leavingIds.insert(targetId)
            refreshOverlayView()
            let work = DispatchWorkItem(block: remove)
            pendingRemovals[targetId] = work
            DispatchQueue.main.asyncAfter(deadline: .now() + nativeLoaderExitDuration, execute: work)
        } else {
            remove()
        }
    }

    private func cancelPendingShow(id: String) {
        pendingShows.removeValue(forKey: id)?.work.cancel()
        pendingOrder.removeAll { $0 == id }
    }

    private func cancelPendingHide(id: String, in window: NativeLoaderWindow) {
        deferredHides.removeValue(forKey: id)?.cancel()
        pendingRemovals.removeValue(forKey: id)?.cancel()
        window.leavingIds.remove(id)
    }
}

final class NativeLoaderWindow: UIWindow, ObservableObject {
    @Published var items: [NativeLoaderItem] = []
    @Published var leavingIds: Set<String> = []
    @Published var blocksTouches = false
    @Published var loaderOnlyTouches = false
    @Published var hitFrames: [String: CGRect] = [:]

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard !items.isEmpty else { return false }
        if blocksTouches {
            return true
        }
        if loaderOnlyTouches {
            return hitFrames.values.contains { $0.insetBy(dx: -8, dy: -8).contains(point) }
        }
        return false
    }
}

struct NativeLoaderItem: Identifiable {
    let rawOptions: [String: Any]
    let id: String
    let style: LoaderStyle
    let placement: LoaderPlacement
    let interactionMode: LoaderInteractionMode
    let reducedMotion: LoaderReducedMotionMode
    let frame: CGRect?
    let message: String
    let size: CGFloat
    let thickness: CGFloat
    let duration: Double
    let speed: Double
    let progress: Double?
    let colors: [Color]
    let uiColors: [UIColor]
    let backgroundColor: Color?
    let scrimColor: Color?
    let cornerRadius: CGFloat
    let blurRadius: CGFloat
    let autoHide: Double?
    let minVisibleDuration: Double
    let accessibilityLabel: String?
    let asset: LoaderAsset?

    /// Label spoken by VoiceOver: `accessibilityLabel`, then `message`, then "Loading".
    var spokenLabel: String {
        if let accessibilityLabel, !accessibilityLabel.isEmpty {
            return accessibilityLabel
        }
        return message.ifEmpty("Loading")
    }

    /// Spoken progress value for determinate loaders.
    var accessibilityProgressValue: String {
        guard let progress else { return "" }
        return "\(Int((progress * 100).rounded())) percent"
    }

    /// Card-style loaders scale slightly on enter/exit; edge loaders only fade.
    var scalesOnTransition: Bool {
        style != .siriV2 && style != .chrome && placement != .around
    }

    init(options: [String: Any]) {
        rawOptions = options
        id = options["id"] as? String ?? "loader-\(UUID().uuidString)"
        style = LoaderStyle(rawValue: (options["style"] as? String) ?? "siri") ?? .siri
        placement = LoaderPlacement(rawValue: (options["placement"] as? String) ?? "center") ?? .center
        let defaultInteractionMode = (options["scrimColor"] as? String) == nil ? "passThrough" : "block"
        interactionMode = LoaderInteractionMode(
            rawValue: (options["interactionMode"] as? String) ?? defaultInteractionMode
        ) ?? .passThrough
        reducedMotion = LoaderReducedMotionMode(rawValue: (options["reducedMotion"] as? String) ?? "system") ?? .system
        frame = loaderFrame(from: options["frame"] as? [String: Any])
        message = options["message"] as? String ?? ""
        size = CGFloat(number(options["size"]) ?? 96)
        thickness = CGFloat(number(options["thickness"]) ?? 5)
        duration = number(options["duration"]) ?? defaultDuration(for: style)
        speed = max(0.1, number(options["speed"]) ?? 1)
        progress = number(options["progress"]).map { max(0, min(1, $0)) }
        uiColors = parseColors(options["colors"] as? [String])
        colors = uiColors.map { Color($0) }
        backgroundColor = color(options["backgroundColor"]).map { Color($0) }
        scrimColor = color(options["scrimColor"]).map { Color($0) }
        cornerRadius = CGFloat(number(options["cornerRadius"]) ?? 24)
        blurRadius = CGFloat(number(options["blurRadius"]) ?? 0)
        autoHide = number(options["autoHide"])
        minVisibleDuration = clampTiming(number(options["minVisibleDuration"]))
        accessibilityLabel = options["accessibilityLabel"] as? String
        asset = LoaderAsset(options: options["asset"] as? [String: Any], fallbackType: style == .image ? .image : .lottie)
    }
}

enum LoaderStyle: String {
    case siri
    case siriV2 = "siri-v2"
    case chrome
    case orbit
    case ring
    case pulse
    case dots
    case bars
    case wave
    case halo
    case lottie
    case image
}

enum LoaderPlacement: String {
    case center
    case top
    case bottom
    case left
    case right
    case fullscreen
    case around
    case custom
}

enum LoaderInteractionMode: String {
    case passThrough
    case block
    case loaderOnly
}

enum LoaderReducedMotionMode: String {
    case system
    case pause
    case slow
    case ignore
}

enum LoaderAssetType: String {
    case lottie
    case image
}

struct LoaderAsset {
    let source: String
    let type: LoaderAssetType
    let loop: Bool
    let speed: Double
    let autoPlay: Bool

    init?(options: [String: Any]?, fallbackType: LoaderAssetType) {
        guard let options, let source = options["source"] as? String, !source.isEmpty else { return nil }
        self.source = source
        type = LoaderAssetType(rawValue: (options["type"] as? String) ?? fallbackType.rawValue) ?? fallbackType
        loop = bool(options["loop"]) ?? true
        speed = number(options["speed"]) ?? 1
        autoPlay = bool(options["autoPlay"]) ?? true
    }
}

struct NativeLoaderRootView: View {
    @ObservedObject var window: NativeLoaderWindow

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                ForEach(window.items) { item in
                    NativeLoaderItemContainer(
                        item: item,
                        isLeaving: window.leavingIds.contains(item.id),
                        showsScrim: item.id == window.items.last?.id
                    ) { scale in
                        itemView(item, geometry: geometry, scale: scale)
                    }
                }
            }
            .coordinateSpace(name: "NativeLoaderWindow")
            .onPreferenceChange(LoaderFramePreferenceKey.self) { frames in
                window.hitFrames = frames
            }
        }
    }

    @ViewBuilder
    private func itemView(_ item: NativeLoaderItem, geometry: GeometryProxy, scale: CGFloat) -> some View {
        if item.style == .siriV2 {
            SiriV2AroundLoaderView(item: item)
                .modifier(ReducedMotionPulse(item: item))
                .frame(width: geometry.size.width, height: geometry.size.height)
                .ignoresSafeArea()
        } else if item.placement == .around {
            AroundLoaderView(item: item)
                .modifier(ReducedMotionPulse(item: item))
                .frame(width: geometry.size.width, height: geometry.size.height)
                .ignoresSafeArea()
        } else if item.style == .chrome {
            ChromeLoader(item: item)
                .modifier(ReducedMotionPulse(item: item))
                .frame(height: max(item.thickness, 3))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.top, geometry.safeAreaInsets.top)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(item.spokenLabel)
                .accessibilityValue(item.accessibilityProgressValue)
                .accessibilityAddTraits(.updatesFrequently)
                .background(
                    GeometryReader { geo in
                        Color.clear.preference(
                            key: LoaderFramePreferenceKey.self,
                            value: [item.id: geo.frame(in: .named("NativeLoaderWindow"))]
                        )
                    }
                )
        } else {
            LoaderCardView(item: item)
                .scaleEffect(scale)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment(for: item.placement))
                .padding(padding(for: item.placement, safeArea: geometry.safeAreaInsets))
        }
    }

    private func alignment(for placement: LoaderPlacement) -> Alignment {
        switch placement {
        case .top:
            return .top
        case .bottom:
            return .bottom
        case .left:
            return .leading
        case .right:
            return .trailing
        case .custom:
            return .topLeading
        default:
            return .center
        }
    }

    private func padding(for placement: LoaderPlacement, safeArea: EdgeInsets) -> EdgeInsets {
        switch placement {
        case .top:
            return EdgeInsets(top: max(safeArea.top, 16), leading: 16, bottom: 16, trailing: 16)
        case .bottom:
            return EdgeInsets(top: 16, leading: 16, bottom: max(safeArea.bottom, 16), trailing: 16)
        case .left:
            return EdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 16)
        case .right:
            return EdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 16)
        default:
            return EdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 16)
        }
    }
}

struct LoaderCardView: View {
    let item: NativeLoaderItem

    var body: some View {
        VStack(spacing: item.message.isEmpty ? 0 : 12) {
            LoaderGraphicView(item: item)
                .modifier(ReducedMotionPulse(item: item))
                .frame(width: item.size, height: item.size)

            if !item.message.isEmpty {
                Text(item.message)
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                    // Wrap long messages at a readable width instead of stretching
                    // the card across wide (unfolded / tablet) windows.
                    .modifier(MaxProposedWidth(maxWidth: 280))
            }
        }
        .padding(18)
        .frame(
            width: item.placement == .custom ? item.frame?.width : nil,
            height: item.placement == .custom ? item.frame?.height : nil
        )
        .background(cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: item.cornerRadius, style: .continuous))
        .shadow(color: .black.opacity(0.22), radius: 28, x: 0, y: 14)
        .blur(radius: item.blurRadius)
        .offset(x: item.placement == .custom ? (item.frame?.minX ?? 0) : 0, y: item.placement == .custom ? (item.frame?.minY ?? 0) : 0)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.spokenLabel)
        .accessibilityValue(item.accessibilityProgressValue)
        .accessibilityAddTraits(.updatesFrequently)
        .background(
            GeometryReader { geo in
                Color.clear.preference(
                    key: LoaderFramePreferenceKey.self,
                    value: [item.id: geo.frame(in: .named("NativeLoaderWindow"))]
                )
            }
        )
    }

    private var cardBackground: some View {
        ZStack {
            if let backgroundColor = item.backgroundColor {
                backgroundColor
            } else {
                // System HUD material: blurs the app behind like iOS system
                // overlays. Kept dark in both appearances because the default
                // loader palette and white message text are tuned for a dark backdrop.
                Rectangle()
                    .fill(.ultraThinMaterial)
                    .environment(\.colorScheme, .dark)
                Color.black.opacity(0.42)
            }
            RoundedRectangle(cornerRadius: item.cornerRadius, style: .continuous)
                .stroke(Color.white.opacity(0.08), lineWidth: 1)
        }
    }
}

/// Caps the width proposed to its content without making it greedy: short
/// content keeps its natural width, long content wraps at `maxWidth`, and a
/// narrower proposal (such as a custom card frame) still wins.
struct MaxProposedWidth: ViewModifier {
    let maxWidth: CGFloat

    func body(content: Content) -> some View {
        MaxProposedWidthLayout(maxWidth: maxWidth) {
            content
        }
    }
}

private struct MaxProposedWidthLayout: Layout {
    let maxWidth: CGFloat

    private func capped(_ proposal: ProposedViewSize) -> ProposedViewSize {
        ProposedViewSize(width: proposal.width.map { min($0, maxWidth) } ?? maxWidth, height: proposal.height)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(capped(proposal)) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(
            at: CGPoint(x: bounds.midX, y: bounds.midY),
            anchor: .center,
            proposal: ProposedViewSize(width: bounds.width, height: bounds.height)
        )
    }
}

struct AroundLoaderView: View {
    let item: NativeLoaderItem
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            let rotation = Angle.degrees(time * 140)
            ZStack {
                Rectangle()
                    .strokeBorder(Color.white.opacity(0.05), lineWidth: item.thickness)
                Rectangle()
                    .trim(from: 0, to: 0.36)
                    .stroke(
                        AngularGradient(colors: item.colors, center: .center),
                        style: StrokeStyle(lineWidth: item.thickness, lineCap: .round, lineJoin: .round)
                    )
                    .rotationEffect(rotation)
                    .padding(item.thickness / 2)

                if !item.message.isEmpty {
                    Text(item.message)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(.black.opacity(0.58), in: Capsule())
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.spokenLabel)
        .accessibilityAddTraits(.updatesFrequently)
    }
}

struct SiriV2AroundLoaderView: View {
    let item: NativeLoaderItem
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            let rotation = time * 360
            let radius = max(28, item.thickness * 4.8)
            let crispWidth = max(8, item.thickness * 1.15)
            let glowWidth = max(28, item.thickness * 3.6)
            let gradient = AngularGradient(
                colors: item.colors,
                center: .center,
                startAngle: .degrees(rotation),
                endAngle: .degrees(rotation + 360)
            )

            ZStack {
                SiriV2EdgeBandShape(thickness: glowWidth, cornerRadius: radius + glowWidth * 0.35, phase: time * .pi * 2, wobble: 0)
                    .fill(Color.white.opacity(0.06), style: FillStyle(eoFill: true))
                    .blur(radius: item.thickness * 2)

                SiriV2EdgeBandShape(thickness: glowWidth, cornerRadius: radius + glowWidth * 0.35, phase: time * .pi * 2, wobble: 0)
                    .fill(gradient, style: FillStyle(eoFill: true))
                    .blur(radius: item.thickness * 2.4)
                    .opacity(0.94)

                SiriV2EdgeBandShape(thickness: crispWidth, cornerRadius: radius, phase: time * .pi * 2, wobble: item.thickness * 0.22)
                    .fill(
                        AngularGradient(
                            colors: item.colors,
                            center: .center,
                            startAngle: .degrees(rotation + 18),
                            endAngle: .degrees(rotation + 378)
                        ),
                        style: FillStyle(eoFill: true)
                    )
                    .opacity(0.88)

                if !item.message.isEmpty {
                    Text(item.message)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(.black.opacity(0.58), in: Capsule())
                }
            }
            .compositingGroup()
            .ignoresSafeArea()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.spokenLabel)
        .accessibilityAddTraits(.updatesFrequently)
    }
}

struct SiriV2EdgeBandShape: Shape {
    var thickness: CGFloat
    var cornerRadius: CGFloat
    var phase: CGFloat
    var wobble: CGFloat

    var animatableData: CGFloat {
        get { phase }
        set { phase = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let topInset = wobble * (0.55 + 0.45 * sin(phase + 0.2))
        let rightInset = wobble * (0.55 + 0.45 * sin(phase + 1.6))
        let bottomInset = wobble * (0.55 + 0.45 * sin(phase + 3.0))
        let leftInset = wobble * (0.55 + 0.45 * sin(phase + 4.4))
        let outer = rect.insetBy(dx: -thickness * 0.3, dy: -thickness * 0.3)
        let inner = CGRect(
            x: rect.minX + thickness + leftInset,
            y: rect.minY + thickness + topInset,
            width: max(0, rect.width - (thickness * 2) - leftInset - rightInset),
            height: max(0, rect.height - (thickness * 2) - topInset - bottomInset)
        )

        var path = Path()
        path.addRoundedRect(
            in: outer,
            cornerSize: CGSize(width: cornerRadius + thickness, height: cornerRadius + thickness)
        )
        path.addRoundedRect(
            in: inner,
            cornerSize: CGSize(width: max(0, cornerRadius - thickness), height: max(0, cornerRadius - thickness))
        )
        return path
    }
}

struct LoaderGraphicView: View {
    let item: NativeLoaderItem
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        switch item.style {
        case .lottie:
            if let asset = item.asset {
                NativeLottieView(
                    asset: asset,
                    paused: item.reducedMotion == .pause || (reduceMotion && item.reducedMotion == .system),
                    speedScale: reduceMotion && item.reducedMotion == .slow ? 0.35 : 1
                )
            } else {
                RingLoader(item: item, reduceMotion: reduceMotion)
            }
        case .image:
            if let asset = item.asset {
                NativeImageAssetLoader(item: item, asset: asset, reduceMotion: reduceMotion)
            } else {
                HaloLoader(item: item, reduceMotion: reduceMotion)
            }
        case .siri:
            SiriLoader(item: item, reduceMotion: reduceMotion)
        case .siriV2:
            SiriLoader(item: item, reduceMotion: reduceMotion)
        case .chrome:
            ChromeLoader(item: item)
        case .orbit:
            OrbitLoader(item: item, reduceMotion: reduceMotion)
        case .ring:
            RingLoader(item: item, reduceMotion: reduceMotion)
        case .pulse:
            PulseLoader(item: item, reduceMotion: reduceMotion)
        case .dots:
            DotsLoader(item: item, reduceMotion: reduceMotion)
        case .bars:
            BarsLoader(item: item, reduceMotion: reduceMotion)
        case .wave:
            WaveLoader(item: item, reduceMotion: reduceMotion)
        case .halo:
            HaloLoader(item: item, reduceMotion: reduceMotion)
        }
    }
}

struct ChromeLoader: View {
    let item: NativeLoaderItem
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            Canvas { canvas, size in
                let thickness = max(2, min(item.thickness, size.height))
                let track = CGRect(
                    x: 0,
                    y: (size.height - thickness) / 2,
                    width: size.width,
                    height: thickness
                )
                canvas.fill(
                    Path(roundedRect: track, cornerRadius: thickness / 2),
                    with: .color(item.colors[0].opacity(0.18))
                )

                let bar: CGRect
                if let progress = item.progress {
                    bar = CGRect(
                        x: 0,
                        y: track.minY,
                        width: size.width * max(0, min(1, progress)),
                        height: thickness
                    )
                } else {
                    let phase = time.truncatingRemainder(dividingBy: 1)
                    let segmentWidth = max(size.width * 0.42, thickness * 12)
                    let xOffset = -segmentWidth + (size.width + segmentWidth * 2) * phase
                    bar = CGRect(x: xOffset, y: track.minY, width: segmentWidth, height: thickness)
                }

                guard bar.width > 0 else { return }

                let glow = bar.insetBy(dx: -thickness * 2, dy: -thickness)
                canvas.fill(
                    Path(roundedRect: glow, cornerRadius: glow.height / 2),
                    with: .color(item.colors[1].opacity(0.18))
                )
                canvas.fill(
                    Path(roundedRect: bar, cornerRadius: thickness / 2),
                    with: .linearGradient(
                        Gradient(colors: item.colors),
                        startPoint: CGPoint(x: bar.minX, y: track.midY),
                        endPoint: CGPoint(x: bar.maxX, y: track.midY)
                    )
                )
            }
        }
    }
}

struct SiriLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            ZStack {
                ForEach(0..<4, id: \.self) { index in
                    let angle = time * 1.8 + Double(index) * .pi / 2
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [
                                    item.colors[index % item.colors.count],
                                    item.colors[(index + 1) % item.colors.count].opacity(0.35),
                                    .clear
                                ],
                                center: .center,
                                startRadius: 1,
                                endRadius: item.size * 0.42
                            )
                        )
                        .frame(width: item.size * 0.74, height: item.size * 0.74)
                        .blur(radius: item.size * 0.05)
                        .scaleEffect(0.76 + 0.2 * sin(angle + Double(index)))
                        .offset(
                            x: cos(angle) * item.size * 0.11,
                            y: sin(angle * 1.1) * item.size * 0.11
                        )
                        .blendMode(.screen)
                }
                Circle()
                    .stroke(Color.white.opacity(0.18), lineWidth: 1)
                    .frame(width: item.size * 0.78, height: item.size * 0.78)
            }
        }
    }
}

struct OrbitLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            ZStack {
                Circle()
                    .stroke(item.colors[0].opacity(0.16), lineWidth: item.thickness)
                    .frame(width: item.size * 0.72, height: item.size * 0.72)

                ForEach(0..<6, id: \.self) { index in
                    let angle = time * 2.4 + Double(index) * .pi / 3
                    let color = item.colors[index % item.colors.count]
                    let dotSize = item.size * 0.12
                    let xOffset = CGFloat(cos(angle)) * item.size * 0.36
                    let yOffset = CGFloat(sin(angle)) * item.size * 0.36
                    let opacity = 0.35 + 0.65 * Double(index + 1) / 6
                    Circle()
                        .fill(color)
                        .frame(width: dotSize, height: dotSize)
                        .offset(x: xOffset, y: yOffset)
                        .opacity(opacity)
                }
            }
        }
    }
}

struct RingLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            ZStack {
                Circle()
                    .stroke(item.colors[0].opacity(0.14), lineWidth: item.thickness)
                Circle()
                    .trim(from: 0, to: CGFloat(item.progress ?? 0.72))
                    .stroke(
                        AngularGradient(colors: item.colors, center: .center),
                        style: StrokeStyle(lineWidth: item.thickness, lineCap: .round)
                    )
                    .rotationEffect(.degrees(item.progress == nil ? time * 180 : -90))
            }
            .padding(item.thickness)
        }
    }
}

struct PulseLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            ZStack {
                ForEach(0..<4, id: \.self) { index in
                    let phase = (time / 1.35 + Double(index) * 0.18).truncatingRemainder(dividingBy: 1)
                    Circle()
                        .stroke(item.colors[index % item.colors.count], lineWidth: item.thickness)
                        .scaleEffect(0.18 + phase * 1.15)
                        .opacity(1 - phase)
                }
            }
            .padding(item.thickness * 2)
        }
    }
}

struct DotsLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            HStack(spacing: item.size * 0.08) {
                ForEach(0..<3, id: \.self) { index in
                    let signal = sin(time * 4 + Double(index) * 0.8)
                    let yOffset = CGFloat(signal) * item.size * 0.12
                    let dotSize = item.size * 0.18
                    let opacity = 0.55 + 0.45 * (signal + 1) / 2
                    let color = item.colors[index % item.colors.count]
                    Circle()
                        .fill(color)
                        .frame(width: dotSize, height: dotSize)
                        .offset(y: yOffset)
                        .opacity(opacity)
                }
            }
        }
    }
}

struct BarsLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            HStack(alignment: .center, spacing: item.size * 0.055) {
                ForEach(0..<5, id: \.self) { index in
                    let scale = 0.35 + 0.65 * (sin(time * 4.2 + Double(index) * 0.72) + 1) / 2
                    Capsule()
                        .fill(
                            LinearGradient(
                                colors: [item.colors[index % item.colors.count], item.colors[(index + 1) % item.colors.count]],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                        .frame(width: item.size * 0.095, height: item.size * 0.62 * scale)
                }
            }
        }
    }
}

struct WaveLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            Canvas { canvas, size in
                var path = Path()
                let midY = size.height / 2
                for xValue in stride(from: 0, through: size.width, by: 2) {
                    let progress = xValue / size.width
                    let phase = Double(progress) * Double.pi * 2 + time * 3.2
                    let yValue = midY + CGFloat(sin(phase)) * size.height * 0.18
                    if xValue == 0 {
                        path.move(to: CGPoint(x: xValue, y: yValue))
                    } else {
                        path.addLine(to: CGPoint(x: xValue, y: yValue))
                    }
                }
                canvas.stroke(path, with: .linearGradient(
                    Gradient(colors: item.colors),
                    startPoint: CGPoint(x: 0, y: midY),
                    endPoint: CGPoint(x: size.width, y: midY)
                ), style: StrokeStyle(lineWidth: item.thickness, lineCap: .round))
            }
        }
    }
}

struct HaloLoader: View {
    let item: NativeLoaderItem
    let reduceMotion: Bool

    var body: some View {
        TimelineView(.animation) { context in
            let time = animationTime(context.date, item: item, reduceMotion: reduceMotion)
            ZStack {
                Circle()
                    .fill(AngularGradient(colors: item.colors, center: .center))
                    .blur(radius: item.size * 0.08)
                    .rotationEffect(.degrees(time * 120))
                    .opacity(0.9)
                Circle()
                    .fill(Color.black.opacity(0.46))
                    .padding(item.thickness * 2.5)
                Circle()
                    .stroke(Color.white.opacity(0.16), lineWidth: 1)
                    .padding(item.thickness)
            }
        }
    }
}

struct NativeLottieView: UIViewRepresentable {
    let asset: LoaderAsset
    /// Reduced motion: hold a static frame instead of playing.
    var paused = false
    /// Reduced motion `slow`: playback speed multiplier.
    var speedScale: Double = 1

    /// Latest playback settings. Async (remote) loads read these on completion
    /// instead of the values captured when the view was created.
    final class Coordinator {
        var autoPlay = true
        var paused = false
        var speed: Double = 1

        var shouldPlay: Bool {
            autoPlay && !paused
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> LottieAnimationView {
        let view = LottieAnimationView()
        view.backgroundColor = .clear
        view.contentMode = .scaleAspectFit
        sync(context.coordinator)
        view.loopMode = asset.loop ? .loop : .playOnce
        view.animationSpeed = CGFloat(context.coordinator.speed)
        load(asset: asset, into: view, coordinator: context.coordinator)
        return view
    }

    func updateUIView(_ view: LottieAnimationView, context: Context) {
        let coordinator = context.coordinator
        sync(coordinator)
        view.loopMode = asset.loop ? .loop : .playOnce
        view.animationSpeed = CGFloat(coordinator.speed)
        if coordinator.shouldPlay && !view.isAnimationPlaying {
            view.play()
        } else if !coordinator.shouldPlay && view.isAnimationPlaying {
            view.pause()
            if coordinator.paused {
                view.currentProgress = Self.staticFrameProgress
            }
        }
    }

    private func sync(_ coordinator: Coordinator) {
        coordinator.autoPlay = asset.autoPlay
        coordinator.paused = paused
        coordinator.speed = asset.speed * speedScale
    }

    /// Middle of the composition: loader animations often start or end on an
    /// empty frame, so the midpoint is the most representative still.
    private static let staticFrameProgress: AnimationProgressTime = 0.5

    private static func startIfNeeded(_ view: LottieAnimationView, coordinator: Coordinator) {
        view.animationSpeed = CGFloat(coordinator.speed)
        if coordinator.shouldPlay {
            view.play()
        } else if coordinator.paused {
            view.currentProgress = staticFrameProgress
        }
    }

    private func load(asset: LoaderAsset, into view: LottieAnimationView, coordinator: Coordinator) {
        let source = asset.source
        if source.hasPrefix("data:"), let data = dataFromDataUrl(source) {
            view.animation = lottieAnimation(from: data)
            Self.startIfNeeded(view, coordinator: coordinator)
            return
        }

        if let data = source.trimmingCharacters(in: .whitespacesAndNewlines).data(using: .utf8),
           source.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("{") {
            view.animation = lottieAnimation(from: data)
            Self.startIfNeeded(view, coordinator: coordinator)
            return
        }

        if let url = URL(string: source), url.scheme == "http" || url.scheme == "https" {
            LottieAnimation.loadedFrom(url: url, closure: { animation in
                view.animation = animation
                Self.startIfNeeded(view, coordinator: coordinator)
            })
            return
        }

        if let url = URL(string: source), url.isFileURL {
            view.animation = LottieAnimation.filepath(url.path)
        } else if FileManager.default.fileExists(atPath: source) {
            view.animation = LottieAnimation.filepath(source)
        } else {
            let name = (source as NSString).deletingPathExtension
            view.animation = LottieAnimation.named(name)
        }

        Self.startIfNeeded(view, coordinator: coordinator)
    }

    private func lottieAnimation(from data: Data) -> LottieAnimation? {
        do {
            return try LottieAnimation.from(data: data)
        } catch {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("native-loader-\(UUID().uuidString).json")
            try? data.write(to: url)
            return LottieAnimation.filepath(url.path)
        }
    }
}

struct NativeImageLoaderView: UIViewRepresentable {
    let asset: LoaderAsset

    func makeUIView(context: Context) -> UIImageView {
        let view = UIImageView()
        view.backgroundColor = .clear
        view.contentMode = .scaleAspectFit
        view.image = image(from: asset.source)
        return view
    }

    func updateUIView(_ view: UIImageView, context: Context) {
        if view.image == nil {
            view.image = image(from: asset.source)
        }
    }

    private func image(from source: String) -> UIImage? {
        if source.hasPrefix("data:"), let data = dataFromDataUrl(source) {
            return UIImage(data: data)
        }
        if let url = URL(string: source), url.isFileURL {
            return UIImage(contentsOfFile: url.path)
        }
        if FileManager.default.fileExists(atPath: source) {
            return UIImage(contentsOfFile: source)
        }
        return UIImage(named: source)
    }
}

struct NativeImageAssetLoader: View {
    let item: NativeLoaderItem
    let asset: LoaderAsset
    let reduceMotion: Bool

    private var paused: Bool {
        item.progress != nil || !asset.autoPlay || item.reducedMotion == .pause || (reduceMotion && item.reducedMotion == .system)
    }

    var body: some View {
        TimelineView(.animation(paused: paused)) { timeline in
            NativeImageLoaderView(asset: asset)
                .rotationEffect(.degrees(rotation(at: timeline.date)))
        }
    }

    private func rotation(at date: Date) -> Double {
        if let progress = item.progress {
            return progress * 360
        }
        guard asset.autoPlay else { return 0 }
        let cycles = animationTime(date, item: item, reduceMotion: reduceMotion)
        let visibleCycle = asset.loop ? cycles.truncatingRemainder(dividingBy: 1) : min(cycles, 1)
        return visibleCycle * 360
    }
}

/// Exit is shorter than the entrance so dismissal feels responsive.
let nativeLoaderExitDuration: TimeInterval = 0.16

/// Fades (and for cards, slightly scales) a loader in on appear and out while
/// leaving. The scrim fades together with its loader instead of popping.
struct NativeLoaderItemContainer<Content: View>: View {
    let item: NativeLoaderItem
    let isLeaving: Bool
    let showsScrim: Bool
    @ViewBuilder let content: (CGFloat) -> Content

    @State private var appeared = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let visible = appeared && !isLeaving
        let scale: CGFloat = visible || reduceMotion || !item.scalesOnTransition ? 1 : 0.96
        ZStack {
            if showsScrim, let scrim = item.scrimColor {
                scrim.ignoresSafeArea()
            }
            content(scale)
        }
        .opacity(visible ? 1 : 0)
        .animation(.easeOut(duration: nativeLoaderExitDuration), value: isLeaving)
        .onAppear {
            // Strong ease-out (cubic-bezier(0.23, 1, 0.32, 1)) for the entrance.
            withAnimation(.timingCurve(0.23, 1, 0.32, 1, duration: 0.22)) {
                appeared = true
            }
        }
    }
}

/// When the system reduce-motion setting is on and `reducedMotion` is
/// `system`, loaders stop moving; this keeps a gentle opacity pulse so the
/// UI still reads as busy instead of frozen.
struct ReducedMotionPulse: ViewModifier {
    let item: NativeLoaderItem
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var active: Bool {
        reduceMotion && item.reducedMotion == .system && item.progress == nil
    }

    func body(content: Content) -> some View {
        if active {
            TimelineView(.animation) { context in
                let phase = context.date.timeIntervalSinceReferenceDate * 2 * .pi / 1.6
                content.opacity(0.775 + 0.225 * cos(phase))
            }
        } else {
            content
        }
    }
}

struct LoaderFramePreferenceKey: PreferenceKey {
    static var defaultValue: [String: CGRect] = [:]

    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}

private func animationTime(_ date: Date, item: NativeLoaderItem, reduceMotion: Bool) -> Double {
    if item.reducedMotion == .pause || (reduceMotion && item.reducedMotion == .system) {
        return 0
    }
    let speed = reduceMotion && item.reducedMotion == .slow ? max(0.1, item.speed * 0.35) : item.speed
    return date.timeIntervalSinceReferenceDate * speed * (1000 / item.duration)
}

/// `showDelay` / `minVisibleDuration` are clamped to 0...600000 ms (10 minutes).
func clampTiming(_ value: Double?) -> Double {
    return min(600_000, max(0, value ?? 0))
}

private func defaultDuration(for style: LoaderStyle) -> Double {
    switch style {
    case .siri:
        return 1500
    case .siriV2:
        return 1600
    case .chrome:
        return 1200
    case .pulse:
        return 1350
    case .dots, .bars:
        return 780
    default:
        return 1100
    }
}

private func parseColors(_ values: [String]?) -> [UIColor] {
    let parsed = values?.compactMap { color($0) } ?? []
    if parsed.isEmpty {
        return [
            UIColor(red: 0.44, green: 0.96, blue: 1.0, alpha: 1),
            UIColor(red: 0.55, green: 0.36, blue: 0.96, alpha: 1),
            UIColor(red: 1.0, green: 0.31, blue: 0.80, alpha: 1),
            UIColor(red: 1.0, green: 0.97, blue: 0.68, alpha: 1)
        ]
    }
    return parsed
}

private func color(_ value: Any?) -> UIColor? {
    guard let string = value as? String else { return nil }
    let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("#") {
        return hexColor(trimmed)
    }
    if trimmed.lowercased().hasPrefix("rgba(") {
        return rgbaColor(trimmed)
    }
    if trimmed.lowercased().hasPrefix("rgb(") {
        return rgbColor(trimmed)
    }
    return nil
}

private func hexColor(_ value: String) -> UIColor? {
    let hex = String(value.dropFirst())
    let expanded: String
    switch hex.count {
    case 3:
        expanded = hex.map { "\($0)\($0)" }.joined() + "ff"
    case 4:
        expanded = hex.map { "\($0)\($0)" }.joined()
    case 6:
        expanded = hex + "ff"
    case 8:
        expanded = hex
    default:
        return nil
    }

    guard let raw = UInt64(expanded, radix: 16) else { return nil }
    let red = CGFloat((raw & 0xff000000) >> 24) / 255
    let green = CGFloat((raw & 0x00ff0000) >> 16) / 255
    let blue = CGFloat((raw & 0x0000ff00) >> 8) / 255
    let alpha = CGFloat(raw & 0x000000ff) / 255
    return UIColor(red: red, green: green, blue: blue, alpha: alpha)
}

private func rgbColor(_ value: String) -> UIColor? {
    let parts = value
        .replacingOccurrences(of: "rgb(", with: "")
        .replacingOccurrences(of: ")", with: "")
        .split(separator: ",")
        .compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
    guard parts.count == 3 else { return nil }
    return UIColor(red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255, alpha: 1)
}

private func rgbaColor(_ value: String) -> UIColor? {
    let parts = value
        .replacingOccurrences(of: "rgba(", with: "")
        .replacingOccurrences(of: ")", with: "")
        .split(separator: ",")
        .compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
    guard parts.count == 4 else { return nil }
    return UIColor(red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255, alpha: parts[3])
}

private func insets(from options: [String: Any]?) -> UIEdgeInsets {
    guard let options else { return .zero }
    return UIEdgeInsets(
        top: CGFloat(number(options["top"]) ?? 0),
        left: CGFloat(number(options["left"]) ?? 0),
        bottom: CGFloat(number(options["bottom"]) ?? 0),
        right: CGFloat(number(options["right"]) ?? 0)
    )
}

/// Frame the WebView should have for a `resize` layout (or an explicit `frame`),
/// computed from the superview's current bounds so it follows window size changes.
private func webViewLayoutFrame(for options: [String: Any], target: UIView) -> CGRect? {
    if let frameOptions = options["frame"] as? [String: Any] {
        return loaderFrame(from: frameOptions)
    }
    guard (options["mode"] as? String) == "resize", let superview = target.superview else { return nil }
    return superview.bounds.inset(by: insets(from: options["insets"] as? [String: Any]))
}

private func loaderFrame(from options: [String: Any]?) -> CGRect? {
    guard let options,
          let xValue = number(options["x"]),
          let yValue = number(options["y"]),
          let widthValue = number(options["width"]),
          let heightValue = number(options["height"]) else { return nil }
    return CGRect(x: xValue, y: yValue, width: widthValue, height: heightValue)
}

private func number(_ value: Any?) -> Double? {
    if let number = value as? NSNumber {
        return number.doubleValue
    }
    return value as? Double
}

private func bool(_ value: Any?) -> Bool? {
    if let value = value as? Bool {
        return value
    }
    return (value as? NSNumber)?.boolValue
}

private func dataFromDataUrl(_ source: String) -> Data? {
    guard let comma = source.firstIndex(of: ",") else { return nil }
    let metadata = String(source[..<comma]).lowercased()
    let payload = String(source[source.index(after: comma)...])
    if metadata.contains(";base64") {
        return Data(base64Encoded: payload)
    }
    return payload.removingPercentEncoding?.data(using: .utf8)
}

private extension String {
    func ifEmpty(_ fallback: String) -> String {
        isEmpty ? fallback : self
    }
}
// swiftlint:enable file_length
