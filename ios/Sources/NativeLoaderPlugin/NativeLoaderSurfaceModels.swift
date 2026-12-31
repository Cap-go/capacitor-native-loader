import CoreGraphics
import Foundation
import UIKit

public enum NativeLoaderSurfaceStyle: String, CaseIterable {
    case spinner
    case ring
    case pulse
    case dots
    case bars
    case orbit
    case wave
    case halo
    case siri

    public static func resolve(_ raw: String?) -> NativeLoaderSurfaceStyle {
        guard let raw else { return .spinner }
        let normalized = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return NativeLoaderSurfaceStyle(rawValue: normalized) ?? .spinner
    }
}

public struct NativeLoaderRGBA {
    public let red: CGFloat
    public let green: CGFloat
    public let blue: CGFloat
    public let alpha: CGFloat

    public init(red: CGFloat, green: CGFloat, blue: CGFloat, alpha: CGFloat = 1.0) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }

    public func withAlpha(_ multiplier: CGFloat) -> NativeLoaderRGBA {
        let clamped = max(0.0, min(1.0, alpha * multiplier))
        return NativeLoaderRGBA(red: red, green: green, blue: blue, alpha: clamped)
    }

    public func cgColor(in colorSpace: CGColorSpace) -> CGColor {
        let components: [CGFloat] = [red, green, blue, alpha]
        return CGColor(colorSpace: colorSpace, components: components) ?? UIColor.white.cgColor
    }

    public var uiColor: UIColor {
        UIColor(red: red, green: green, blue: blue, alpha: alpha)
    }

    public static let defaultAccent = NativeLoaderRGBA(red: 0.22, green: 0.74, blue: 0.97, alpha: 1.0)
    public static let defaultSecondary = NativeLoaderRGBA(red: 0.55, green: 0.36, blue: 0.96, alpha: 1.0)
    public static let defaultText = NativeLoaderRGBA(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.95)

    public static func parse(_ raw: String?) -> NativeLoaderRGBA? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        if trimmed.hasPrefix("#") {
            return parseHex(trimmed)
        }
        let lower = trimmed.lowercased()
        if lower.hasPrefix("rgba(") {
            return parseRgbTuple(lower, prefix: "rgba(", expectedCount: 4)
        }
        if lower.hasPrefix("rgb(") {
            return parseRgbTuple(lower, prefix: "rgb(", expectedCount: 3)
        }
        return nil
    }

    private static func parseHex(_ value: String) -> NativeLoaderRGBA? {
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
        return NativeLoaderRGBA(
            red: CGFloat((raw & 0xff00_0000) >> 24) / 255.0,
            green: CGFloat((raw & 0x00ff_0000) >> 16) / 255.0,
            blue: CGFloat((raw & 0x0000_ff00) >> 8) / 255.0,
            alpha: CGFloat(raw & 0x0000_00ff) / 255.0
        )
    }

    private static func parseRgbTuple(_ value: String, prefix: String, expectedCount: Int) -> NativeLoaderRGBA? {
        let inner = value
            .replacingOccurrences(of: prefix, with: "")
            .replacingOccurrences(of: ")", with: "")
        let parts = inner
            .split(separator: ",")
            .compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard parts.count == expectedCount else { return nil }
        let alpha = expectedCount == 4 ? max(0.0, min(1.0, parts[3])) : 1.0
        return NativeLoaderRGBA(
            red: CGFloat(max(0.0, min(255.0, parts[0])) / 255.0),
            green: CGFloat(max(0.0, min(255.0, parts[1])) / 255.0),
            blue: CGFloat(max(0.0, min(255.0, parts[2])) / 255.0),
            alpha: CGFloat(alpha)
        )
    }
}

public struct NativeLoaderSurfaceState {
    public var style: NativeLoaderSurfaceStyle = .spinner
    public var accentColor: NativeLoaderRGBA = .defaultAccent
    public var secondaryColor: NativeLoaderRGBA = .defaultSecondary
    public var text: String = ""
    public var textColor: NativeLoaderRGBA = .defaultText
    public var backgroundColor: NativeLoaderRGBA?
    public var thickness: CGFloat?
    public var speed: Double = 1.0
    public var progress: Double?
    public var isPlaying: Bool = true

    public init() {}

    public init(options: [String: String]) {
        self.apply(options: options)
    }

    public mutating func apply(options: [String: String]) {
        if let rawStyle = options["style"] {
            style = NativeLoaderSurfaceStyle.resolve(rawStyle)
        }
        applyColors(options)
        applyTextAndMetrics(options)
        if let rawProgress = options["progress"] {
            applyProgress(rawProgress)
        }
        if let rawPlaying = options["playing"] {
            isPlaying = rawPlaying != "false" && rawPlaying != "0"
        }
    }

    private mutating func applyColors(_ options: [String: String]) {
        if let rawAccent = options["accentColor"] ?? options["color"],
           let parsed = NativeLoaderRGBA.parse(rawAccent) {
            accentColor = parsed
        }
        if let rawSecondary = options["secondaryColor"],
           let parsed = NativeLoaderRGBA.parse(rawSecondary) {
            secondaryColor = parsed
        } else if let rawColors = options["colors"] {
            let parts = rawColors.split(separator: ",").compactMap { NativeLoaderRGBA.parse(String($0)) }
            if let first = parts.first {
                accentColor = first
            }
            if parts.count > 1 {
                secondaryColor = parts[1]
            }
        }
        if let rawTextColor = options["textColor"],
           let parsed = NativeLoaderRGBA.parse(rawTextColor) {
            textColor = parsed
        }
        if let rawBackground = options["backgroundColor"] {
            let trimmed = rawBackground.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if trimmed.isEmpty || trimmed == "transparent" || trimmed == "none" {
                backgroundColor = nil
            } else {
                backgroundColor = NativeLoaderRGBA.parse(rawBackground)
            }
        }
    }

    private mutating func applyTextAndMetrics(_ options: [String: String]) {
        if let rawText = options["text"] ?? options["message"] {
            text = rawText
        }
        if let rawThickness = options["thickness"], let parsed = Double(rawThickness), parsed > 0 {
            thickness = CGFloat(parsed)
        }
        if let rawSpeed = options["speed"], let parsed = Double(rawSpeed), !parsed.isNaN {
            speed = min(8.0, max(0.1, parsed))
        }
    }

    public mutating func applyProgress(_ rawProgress: String?) {
        guard let rawProgress else {
            progress = nil
            return
        }
        let trimmed = rawProgress.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if trimmed.isEmpty || trimmed == "none" || trimmed == "null" || trimmed == "indeterminate" {
            progress = nil
            return
        }
        if let parsed = Double(trimmed) {
            progress = parsed < 0 ? nil : min(1.0, max(0.0, parsed))
        }
    }

    public func interpolatedColor(at fraction: CGFloat) -> NativeLoaderRGBA {
        let clamped = max(0.0, min(1.0, fraction))
        return NativeLoaderRGBA(
            red: accentColor.red + (secondaryColor.red - accentColor.red) * clamped,
            green: accentColor.green + (secondaryColor.green - accentColor.green) * clamped,
            blue: accentColor.blue + (secondaryColor.blue - accentColor.blue) * clamped,
            alpha: accentColor.alpha + (secondaryColor.alpha - accentColor.alpha) * clamped
        )
    }
}
