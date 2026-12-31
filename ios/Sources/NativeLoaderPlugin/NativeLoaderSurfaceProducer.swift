#if canImport(CapgoNativeSurfaceCore)
import CapgoNativeSurfaceCore
#elseif canImport(CapgoCapacitorNativeSurface)
import CapgoCapacitorNativeSurface
#endif
import CoreGraphics
import CoreVideo
import Foundation
import QuartzCore

#if canImport(CapgoNativeSurfaceCore) || canImport(CapgoCapacitorNativeSurface)
/// Mode A GPU-to-Canvas producer (`producer: "native-loader"`) rendering 60fps native
/// animated loaders into a `CVPixelBuffer` with full stacked RGB+Alpha transparency.
public final class NativeLoaderSurfaceProducer: NSObject, NativeSurfaceProducer {
    public let producerType = "native-loader"

    private let renderQueue = DispatchQueue(label: "app.capgo.nativeloader.surface", qos: .userInteractive)
    private let renderer = NativeLoaderSurfaceRenderer()
    private let colorSpace = CGColorSpaceCreateDeviceRGB()

    private weak var sink: NativeSurfaceSink?
    private var config: NativeSurfaceConfig?
    private var renderTimer: DispatchSourceTimer?
    private var pixelBufferPool: CVPixelBufferPool?
    private var poolWidth = 0
    private var poolHeight = 0
    private var isStopped = true

    private var state = NativeLoaderSurfaceState()
    private var elapsedTime: Double = 0
    private var lastTickTime: CFTimeInterval = 0

    public func start(config: NativeSurfaceConfig, sink: NativeSurfaceSink) throws {
        renderQueue.sync {
            self.stopLocked()
            self.config = config
            self.sink = sink
            self.isStopped = false
            self.state = NativeLoaderSurfaceState(options: config.options)
            self.elapsedTime = 0
            self.lastTickTime = CACurrentMediaTime()
            self.startTimerLocked(fps: config.fps)
            self.renderAndPushLocked()
        }
    }

    public func stop() {
        renderQueue.sync {
            self.stopLocked()
        }
    }

    public func resize(width: Int, height: Int) {
        renderQueue.async { [weak self] in
            guard let self, !self.isStopped, let current = self.config else { return }
            self.config = NativeSurfaceConfig(
                surfaceId: current.surfaceId,
                width: width,
                height: height,
                fps: current.fps,
                bitrate: current.bitrate,
                stackedAlpha: current.stackedAlpha,
                options: current.options
            )
            self.pixelBufferPool = nil
            self.renderAndPushLocked()
        }
    }

    public func handleCommand(_ command: String, payload: [String: String]) -> [String: Any]? {
        return renderQueue.sync {
            return self.executeCommandLocked(command, payload: payload)
        }
    }

    private func executeCommandLocked(_ command: String, payload: [String: String]) -> [String: Any]? {
        if let playbackResult = executePlaybackCommandLocked(command, payload: payload) {
            return playbackResult
        }
        return executeVisualCommandLocked(command, payload: payload)
    }

    private func executePlaybackCommandLocked(_ command: String, payload: [String: String]) -> [String: Any]? {
        switch command {
        case "setSpeed":
            if let rawSpeed = payload["speed"], let parsed = Double(rawSpeed), !parsed.isNaN {
                state.speed = min(8.0, max(0.1, parsed))
            }
            return ["ok": true, "speed": state.speed]
        case "play":
            state.isPlaying = true
            lastTickTime = CACurrentMediaTime()
            renderAndPushLocked()
            return ["ok": true, "playing": true]
        case "pause":
            state.isPlaying = false
            return ["ok": true, "playing": false]
        case "redraw", "refresh":
            renderAndPushLocked()
            return ["ok": true]
        default:
            return nil
        }
    }

    private func executeVisualCommandLocked(_ command: String, payload: [String: String]) -> [String: Any]? {
        switch command {
        case "setStyle", "update":
            state.apply(options: payload)
            renderAndPushLocked()
            return ["ok": true, "style": state.style.rawValue]
        case "setProgress":
            state.applyProgress(payload["progress"])
            renderAndPushLocked()
            if let progress = state.progress {
                return ["ok": true, "progress": progress, "indeterminate": false]
            }
            return ["ok": true, "indeterminate": true]
        case "setText", "setMessage":
            state.text = payload["text"] ?? payload["message"] ?? ""
            renderAndPushLocked()
            return ["ok": true, "text": state.text]
        case "setAccentColor", "setColor":
            state.apply(options: payload)
            renderAndPushLocked()
            return ["ok": true]
        default:
            return nil
        }
    }

    private func stopLocked() {
        isStopped = true
        renderTimer?.cancel()
        renderTimer = nil
        sink = nil
        pixelBufferPool = nil
        poolWidth = 0
        poolHeight = 0
    }

    private func startTimerLocked(fps: Int) {
        renderTimer?.cancel()
        let clampedFps = max(1, min(120, fps))
        let intervalNs = 1_000_000_000 / clampedFps
        let timer = DispatchSource.makeTimerSource(queue: renderQueue)
        timer.schedule(deadline: .now() + .nanoseconds(intervalNs), repeating: .nanoseconds(intervalNs))
        timer.setEventHandler { [weak self] in
            self?.tickLocked()
        }
        renderTimer = timer
        timer.resume()
    }

    private func tickLocked() {
        guard !isStopped else { return }
        let now = CACurrentMediaTime()
        let deltaSec = max(0.0, now - lastTickTime)
        lastTickTime = now
        if state.isPlaying {
            elapsedTime += deltaSec * state.speed
        }
        renderAndPushLocked()
    }

    private func renderAndPushLocked() {
        guard !isStopped, let currentConfig = config, let activeSink = sink else { return }
        let width = currentConfig.width
        let height = currentConfig.height
        let codedHeight = currentConfig.codedHeight

        guard let pixelBuffer = allocatePixelBufferLocked(width: width, height: codedHeight) else { return }
        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        guard let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) else { return }
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
        memset(baseAddress, 0, bytesPerRow * codedHeight)

        let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let context = CGContext(
            data: baseAddress,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: bitmapInfo
        ) else { return }

        // Flip CoreGraphics origin to top-left so drawing coordinates match UIKit and Android Canvas.
        context.translateBy(x: 0, y: CGFloat(height))
        context.scaleBy(x: 1.0, y: -1.0)

        renderer.render(
            in: context,
            width: CGFloat(width),
            height: CGFloat(height),
            time: elapsedTime,
            state: state
        )

        if currentConfig.stackedAlpha {
            packStackedAlpha(baseAddress: baseAddress, width: width, height: height, bytesPerRow: bytesPerRow)
        }

        activeSink.pushPixelBuffer(pixelBuffer, presentationTimeMs: CACurrentMediaTime() * 1000.0)
    }

    private func packStackedAlpha(baseAddress: UnsafeMutableRawPointer, width: Int, height: Int, bytesPerRow: Int) {
        let bytes = baseAddress.assumingMemoryBound(to: UInt8.self)
        for row in 0..<height {
            let srcRow = bytes + row * bytesPerRow
            let dstRow = bytes + (row + height) * bytesPerRow
            for col in 0..<width {
                let offset = col * 4
                let alpha = srcRow[offset + 3]
                if alpha > 0 && alpha < 255 {
                    let inv = 255.0 / Double(alpha)
                    srcRow[offset] = UInt8(min(255, Int(Double(srcRow[offset]) * inv)))
                    srcRow[offset + 1] = UInt8(min(255, Int(Double(srcRow[offset + 1]) * inv)))
                    srcRow[offset + 2] = UInt8(min(255, Int(Double(srcRow[offset + 2]) * inv)))
                }
                srcRow[offset + 3] = 255
                dstRow[offset] = alpha
                dstRow[offset + 1] = alpha
                dstRow[offset + 2] = alpha
                dstRow[offset + 3] = 255
            }
        }
    }

    private func allocatePixelBufferLocked(width: Int, height: Int) -> CVPixelBuffer? {
        if pixelBufferPool == nil || poolWidth != width || poolHeight != height {
            let attrs: [CFString: Any] = [
                kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey: width,
                kCVPixelBufferHeightKey: height,
                kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary
            ]
            var pool: CVPixelBufferPool?
            let status = CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attrs as CFDictionary, &pool)
            guard status == kCVReturnSuccess else { return nil }
            pixelBufferPool = pool
            poolWidth = width
            poolHeight = height
        }
        guard let pool = pixelBufferPool else { return nil }
        var pixelBuffer: CVPixelBuffer?
        let status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBuffer)
        return status == kCVReturnSuccess ? pixelBuffer : nil
    }
}
#endif
