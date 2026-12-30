#if canImport(CapgoNativeSurfaceCore)
import CapgoNativeSurfaceCore
#elseif canImport(CapgoCapacitorNativeSurface)
import CapgoCapacitorNativeSurface
#endif
import Foundation
import QuartzCore
import UIKit

#if canImport(CapgoNativeSurfaceCore) || canImport(CapgoCapacitorNativeSurface)
/// Real native UIView used by Mode B (`viewType: "native-loader-view"`) to embed
/// 60fps animated loaders directly inside same-layer/overlay/underlay containers.
@MainActor
public final class NativeLoaderEmbeddedView: UIView {
    private let renderer = NativeLoaderSurfaceRenderer()
    private var state: NativeLoaderSurfaceState
    private var displayLink: CADisplayLink?
    private var elapsedTime: Double = 0
    private var lastTimestamp: CFTimeInterval = 0

    public init(options: [String: String]) {
        self.state = NativeLoaderSurfaceState(options: options)
        super.init(frame: .zero)
        backgroundColor = .clear
        isOpaque = false
        contentMode = .redraw
        isUserInteractionEnabled = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public func apply(options: [String: String]) {
        state.apply(options: options)
        setNeedsDisplay()
    }

    override public func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil {
            startAnimating()
        } else {
            stopAnimating()
        }
    }

    public func startAnimating() {
        guard displayLink == nil else { return }
        lastTimestamp = CACurrentMediaTime()
        let link = CADisplayLink(target: self, selector: #selector(handleFrame(_:)))
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    public func stopAnimating() {
        displayLink?.invalidate()
        displayLink = nil
    }

    @objc private func handleFrame(_ link: CADisplayLink) {
        let now = link.timestamp
        if lastTimestamp > 0 {
            let deltaSec = min(0.1, max(0.0, now - lastTimestamp))
            if state.isPlaying {
                elapsedTime += deltaSec * state.speed
            }
        }
        lastTimestamp = now
        setNeedsDisplay()
    }

    override public func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        context.clear(rect)
        renderer.render(
            in: context,
            width: bounds.width,
            height: bounds.height,
            time: elapsedTime,
            state: state
        )
    }
}

/// Mode B `NativeViewProvider` (`viewType = "native-loader-view"`).
public final class NativeLoaderViewProvider: NativeViewProvider {
    public let viewType = "native-loader-view"

    public init() {}

    @MainActor
    public func createView(surfaceId: String, options: [String: String]) -> UIView {
        let view = NativeLoaderEmbeddedView(options: options)
        view.accessibilityIdentifier = "native-loader-view-\(surfaceId)"
        return view
    }

    @MainActor
    public func destroyView(surfaceId: String, view: UIView) {
        if let loaderView = view as? NativeLoaderEmbeddedView {
            loaderView.stopAnimating()
        }
    }
}
#endif
