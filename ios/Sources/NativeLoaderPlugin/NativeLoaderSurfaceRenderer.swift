import CoreGraphics
import CoreText
import Foundation

private struct LoaderDrawFrame {
    let center: CGPoint
    let size: CGFloat
    let strokeWidth: CGFloat
    let time: Double
    let state: NativeLoaderSurfaceState
}

public final class NativeLoaderSurfaceRenderer {
    private let colorSpace = CGColorSpaceCreateDeviceRGB()

    public init() {}

    public func render(
        in context: CGContext,
        width: CGFloat,
        height: CGFloat,
        time: Double,
        state: NativeLoaderSurfaceState
    ) {
        guard width > 2, height > 2 else { return }

        context.saveGState()
        context.setAllowsAntialiasing(true)
        context.setShouldAntialias(true)

        if let background = state.backgroundColor {
            drawBackground(in: context, size: CGSize(width: width, height: height), color: background)
        }

        let hasText = !state.text.isEmpty
        let textReserve = hasText ? max(22.0, min(height * 0.28, 44.0)) : 0.0
        let graphicHeight = max(16.0, height - textReserve)
        let graphicSize = min(width, graphicHeight) * (hasText ? 0.78 : 0.82)
        let centerY = hasText ? (graphicHeight * 0.5 + height * 0.03) : (height * 0.5)
        let frame = LoaderDrawFrame(
            center: CGPoint(x: width * 0.5, y: centerY),
            size: graphicSize,
            strokeWidth: resolveStrokeWidth(graphicSize: graphicSize, custom: state.thickness),
            time: time,
            state: state
        )

        drawStyle(in: context, frame: frame)
        if state.progress != nil, [.dots, .orbit, .wave, .halo, .siri].contains(state.style) {
            let outerRing = LoaderDrawFrame(
                center: frame.center, size: graphicSize * 1.16, strokeWidth: frame.strokeWidth * 0.5,
                time: time, state: state
            )
            drawRing(in: context, frame: outerRing)
        }

        if hasText {
            let captionRect = CGRect(
                x: 0,
                y: centerY + graphicSize * 0.5 + max(6.0, height * 0.04),
                width: width,
                height: textReserve
            )
            drawCaption(in: context, text: state.text, color: state.textColor, rect: captionRect)
        }

        context.restoreGState()
    }

    private func resolveStrokeWidth(graphicSize: CGFloat, custom: CGFloat?) -> CGFloat {
        if let custom, custom > 0 {
            return min(graphicSize * 0.22, max(1.5, custom))
        }
        return max(2.5, graphicSize * 0.085)
    }

    private func drawBackground(in context: CGContext, size: CGSize, color: NativeLoaderRGBA) {
        let radius = min(size.width, size.height) * 0.18
        let rect = CGRect(origin: .zero, size: size)
        let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
        context.addPath(path)
        context.setFillColor(color.cgColor(in: colorSpace))
        context.fillPath()
    }

    private func drawStyle(in context: CGContext, frame: LoaderDrawFrame) {
        switch frame.state.style {
        case .spinner:
            drawSpinner(in: context, frame: frame)
        case .ring:
            drawRing(in: context, frame: frame)
        case .pulse:
            drawPulse(in: context, frame: frame)
        case .dots:
            drawDots(in: context, frame: frame)
        case .bars:
            drawBars(in: context, frame: frame)
        case .orbit:
            drawOrbit(in: context, frame: frame)
        case .wave:
            drawWave(in: context, frame: frame)
        case .halo:
            drawHalo(in: context, frame: frame)
        case .siri:
            drawSiri(in: context, frame: frame)
        }
    }

    private func drawSpinner(in context: CGContext, frame: LoaderDrawFrame) {
        let spokeCount = 12
        let innerRadius = frame.size * 0.22
        let outerRadius = frame.size * 0.44
        let activePos = (frame.time * 1.15).truncatingRemainder(dividingBy: 1.0) * Double(spokeCount)

        context.setLineCap(.round)
        context.setLineWidth(max(2.2, frame.size * 0.068))

        for index in 0..<spokeCount {
            let angle = (Double(index) / Double(spokeCount)) * Double.pi * 2.0 - Double.pi * 0.5
            let intensity = spinnerIntensity(index: index, count: spokeCount, active: activePos, progress: frame.state.progress)
            let color = frame.state.interpolatedColor(at: CGFloat(index) / CGFloat(spokeCount) * 0.45).withAlpha(intensity)
            context.setStrokeColor(color.cgColor(in: colorSpace))
            context.beginPath()
            context.move(to: CGPoint(
                x: frame.center.x + CGFloat(cos(angle)) * innerRadius,
                y: frame.center.y + CGFloat(sin(angle)) * innerRadius
            ))
            context.addLine(to: CGPoint(
                x: frame.center.x + CGFloat(cos(angle)) * outerRadius,
                y: frame.center.y + CGFloat(sin(angle)) * outerRadius
            ))
            context.strokePath()
        }
    }

    private func spinnerIntensity(index: Int, count: Int, active: Double, progress: Double?) -> CGFloat {
        if let progress {
            return Double(index) < progress * Double(count) ? 1.0 : 0.18
        }
        var distance = active - Double(index)
        if distance < 0 { distance += Double(count) }
        let normalized = 1.0 - (distance / Double(count))
        return CGFloat(0.16 + 0.84 * pow(normalized, 2.1))
    }

    private func drawRing(in context: CGContext, frame: LoaderDrawFrame) {
        let radius = max(4.0, (frame.size - frame.strokeWidth) * 0.44)
        context.setLineCap(.round)
        context.setLineWidth(frame.strokeWidth)

        context.setStrokeColor(frame.state.accentColor.withAlpha(0.18).cgColor(in: colorSpace))
        context.addArc(center: frame.center, radius: radius, startAngle: 0, endAngle: .pi * 2.0, clockwise: false)
        context.strokePath()

        let sweepRatio = frame.state.progress ?? (0.28 + 0.44 * (0.5 + 0.5 * sin(frame.time * 2.2)))
        guard sweepRatio > 0 else { return }
        let startAngle = frame.state.progress == nil ? CGFloat(frame.time * 3.4 - Double.pi * 0.5) : CGFloat(-Double.pi * 0.5)
        let totalSweep = CGFloat(max(0.02, sweepRatio) * Double.pi * 2.0)

        let segments = 24
        for step in 0..<segments {
            let frac0 = CGFloat(step) / CGFloat(segments)
            let frac1 = CGFloat(step + 1) / CGFloat(segments)
            let segColor = frame.state.interpolatedColor(at: frac1)
            context.setStrokeColor(segColor.cgColor(in: colorSpace))
            context.addArc(
                center: frame.center,
                radius: radius,
                startAngle: startAngle + totalSweep * frac0,
                endAngle: startAngle + totalSweep * frac1,
                clockwise: false
            )
            context.strokePath()
        }
    }

    private func drawPulse(in context: CGContext, frame: LoaderDrawFrame) {
        let ringCount = 3
        let maxRadius = frame.size * 0.46
        context.setLineWidth(max(2.0, frame.strokeWidth * 0.72))

        for index in 0..<ringCount {
            let basePhase = frame.time * 0.78 + Double(index) / Double(ringCount)
            let phase = frame.state.progress ?? basePhase.truncatingRemainder(dividingBy: 1.0)
            let eased = 1.0 - pow(1.0 - phase, 2.2)
            let radius = max(3.0, maxRadius * CGFloat(0.16 + eased * 0.84))
            let fade = CGFloat(max(0.0, 1.0 - phase))
            let color = frame.state.interpolatedColor(at: CGFloat(index) / CGFloat(ringCount)).withAlpha(fade * 0.92)
            context.setStrokeColor(color.cgColor(in: colorSpace))
            context.addArc(center: frame.center, radius: radius, startAngle: 0, endAngle: .pi * 2.0, clockwise: false)
            context.strokePath()
        }

        let coreRadius = frame.size * 0.11 * CGFloat(0.88 + 0.14 * sin(frame.time * 4.5))
        let coreRect = CGRect(
            x: frame.center.x - coreRadius,
            y: frame.center.y - coreRadius,
            width: coreRadius * 2.0,
            height: coreRadius * 2.0
        )
        context.setFillColor(frame.state.accentColor.cgColor(in: colorSpace))
        context.fillEllipse(in: coreRect)
    }

    private func drawDots(in context: CGContext, frame: LoaderDrawFrame) {
        let count = 3
        let baseRadius = frame.size * 0.11
        let spacing = frame.size * 0.30
        let startX = frame.center.x - spacing

        for index in 0..<count {
            let wave = sin(frame.time * 5.2 - Double(index) * 0.85)
            let bounce = CGFloat(wave) * frame.size * 0.14
            let radius = baseRadius * CGFloat(0.78 + 0.28 * ((wave + 1.0) * 0.5))
            let alpha = CGFloat(0.45 + 0.55 * ((wave + 1.0) * 0.5))
            let color = frame.state.interpolatedColor(at: CGFloat(index) / CGFloat(max(1, count - 1))).withAlpha(alpha)
            let rect = CGRect(
                x: startX + CGFloat(index) * spacing - radius,
                y: frame.center.y - bounce - radius,
                width: radius * 2.0,
                height: radius * 2.0
            )
            context.setFillColor(color.cgColor(in: colorSpace))
            context.fillEllipse(in: rect)
        }
    }

    private func drawBars(in context: CGContext, frame: LoaderDrawFrame) {
        let count = 5
        let barWidth = max(3.0, frame.size * 0.11)
        let gap = frame.size * 0.065
        let totalWidth = barWidth * CGFloat(count) + gap * CGFloat(count - 1)
        let startX = frame.center.x - totalWidth * 0.5

        for index in 0..<count {
            let ratio: Double
            if let progress = frame.state.progress {
                let threshold = Double(index + 1) / Double(count)
                ratio = progress >= threshold ? 0.92 : (progress > Double(index) / Double(count) ? 0.62 : 0.26)
            } else {
                ratio = 0.28 + 0.72 * ((sin(frame.time * 5.4 + Double(index) * 0.72) + 1.0) * 0.5)
            }
            let barHeight = max(barWidth, frame.size * 0.70 * CGFloat(ratio))
            let rect = CGRect(
                x: startX + CGFloat(index) * (barWidth + gap),
                y: frame.center.y - barHeight * 0.5,
                width: barWidth,
                height: barHeight
            )
            let path = CGPath(roundedRect: rect, cornerWidth: barWidth * 0.5, cornerHeight: barWidth * 0.5, transform: nil)
            let color = frame.state.interpolatedColor(at: CGFloat(index) / CGFloat(max(1, count - 1)))
            context.addPath(path)
            context.setFillColor(color.cgColor(in: colorSpace))
            context.fillPath()
        }
    }
}

private extension NativeLoaderSurfaceRenderer {
    func drawOrbit(in context: CGContext, frame: LoaderDrawFrame) {
        let orbitRadius = frame.size * 0.36
        context.setLineWidth(max(1.5, frame.strokeWidth * 0.5))
        context.setStrokeColor(frame.state.accentColor.withAlpha(0.18).cgColor(in: colorSpace))
        context.addArc(center: frame.center, radius: orbitRadius, startAngle: 0, endAngle: .pi * 2.0, clockwise: false)
        context.strokePath()

        let dotCount = 6
        let dotRadius = frame.size * 0.068
        for index in 0..<dotCount {
            let angle = frame.time * 2.8 + Double(index) * (Double.pi * 2.0 / Double(dotCount))
            let alpha = CGFloat(0.35 + 0.65 * Double(index + 1) / Double(dotCount))
            let color = frame.state.interpolatedColor(at: CGFloat(index) / CGFloat(dotCount)).withAlpha(alpha)
            let rect = CGRect(
                x: frame.center.x + CGFloat(cos(angle)) * orbitRadius - dotRadius,
                y: frame.center.y + CGFloat(sin(angle)) * orbitRadius - dotRadius,
                width: dotRadius * 2.0,
                height: dotRadius * 2.0
            )
            context.setFillColor(color.cgColor(in: colorSpace))
            context.fillEllipse(in: rect)
        }
    }

    func drawWave(in context: CGContext, frame: LoaderDrawFrame) {
        let waveWidth = frame.size * 0.86
        let startX = frame.center.x - waveWidth * 0.5
        let amplitude = frame.size * 0.18
        let steps = 28

        context.setLineWidth(max(2.5, frame.strokeWidth * 0.8))
        context.setLineCap(.round)

        for step in 0..<steps {
            let frac0 = CGFloat(step) / CGFloat(steps)
            let frac1 = CGFloat(step + 1) / CGFloat(steps)
            let posY0 = frame.center.y + CGFloat(sin(Double(frac0) * Double.pi * 2.0 + frame.time * 4.2)) * amplitude
            let posY1 = frame.center.y + CGFloat(sin(Double(frac1) * Double.pi * 2.0 + frame.time * 4.2)) * amplitude
            context.setStrokeColor(frame.state.interpolatedColor(at: frac1).cgColor(in: colorSpace))
            context.beginPath()
            context.move(to: CGPoint(x: startX + waveWidth * frac0, y: posY0))
            context.addLine(to: CGPoint(x: startX + waveWidth * frac1, y: posY1))
            context.strokePath()
        }
    }

    func drawHalo(in context: CGContext, frame: LoaderDrawFrame) {
        let radius = frame.size * 0.36
        context.setLineCap(.round)
        context.setLineWidth(max(frame.strokeWidth * 1.45, frame.size * 0.13))

        let segments = 32
        let baseAngle = CGFloat(frame.time * 2.4)
        for step in 0..<segments {
            let frac0 = CGFloat(step) / CGFloat(segments)
            let frac1 = CGFloat(step + 1) / CGFloat(segments)
            let blend = CGFloat(0.5 + 0.5 * sin(Double(frac0) * Double.pi * 2.0))
            context.setStrokeColor(frame.state.interpolatedColor(at: blend).withAlpha(0.82).cgColor(in: colorSpace))
            context.addArc(
                center: frame.center,
                radius: radius,
                startAngle: baseAngle + frac0 * .pi * 2.0,
                endAngle: baseAngle + frac1 * .pi * 2.0 + 0.04,
                clockwise: false
            )
            context.strokePath()
        }
    }

    func drawSiri(in context: CGContext, frame: LoaderDrawFrame) {
        let orbRadius = frame.size * 0.25
        let orbitOffset = frame.size * 0.13

        for index in 0..<4 {
            let angle = frame.time * 2.1 + Double(index) * Double.pi * 0.5
            let radius = orbRadius * CGFloat(0.76 + 0.22 * sin(angle + Double(index)))
            let orbCenter = CGPoint(
                x: frame.center.x + CGFloat(cos(angle)) * orbitOffset,
                y: frame.center.y + CGFloat(sin(angle * 1.15)) * orbitOffset
            )
            let color = frame.state.interpolatedColor(at: CGFloat(index) / 3.0)
            let colors = [
                color.withAlpha(0.92).cgColor(in: colorSpace),
                color.withAlpha(0.32).cgColor(in: colorSpace),
                color.withAlpha(0.0).cgColor(in: colorSpace)
            ] as CFArray
            let locations: [CGFloat] = [0.0, 0.55, 1.0]
            if let gradient = CGGradient(colorsSpace: colorSpace, colors: colors, locations: locations) {
                context.drawRadialGradient(
                    gradient,
                    startCenter: orbCenter,
                    startRadius: 0,
                    endCenter: orbCenter,
                    endRadius: radius * 1.35,
                    options: []
                )
            }
        }
    }

    func drawCaption(in context: CGContext, text: String, color: NativeLoaderRGBA, rect: CGRect) {
        let fontSize = max(11.0, min(rect.height * 0.55, rect.width * 0.095))
        let font = CTFontCreateWithName("HelveticaNeue-Medium" as CFString, fontSize, nil)
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font,
            NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String): color.cgColor(in: colorSpace)
        ]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        let lineWidth = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))

        let drawX = max(8.0, (rect.width - lineWidth) * 0.5)
        let baselineY = min(rect.minY + ascent, rect.maxY - descent)

        context.saveGState()
        context.textMatrix = CGAffineTransform(scaleX: 1.0, y: -1.0)
        context.textPosition = CGPoint(x: drawX, y: baselineY)
        CTLineDraw(line, context)
        context.restoreGState()
    }
}
