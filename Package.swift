// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CapgoCapacitorNativeLoader",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "CapgoCapacitorNativeLoader",
            targets: ["NativeLoaderPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0"),
        .package(url: "https://github.com/airbnb/lottie-spm.git", from: "4.6.0"),
        .package(url: "https://github.com/Cap-go/capacitor-native-surface.git", from: "9.1.1"), // native-surface (configured by sync hook)
    ],
    targets: [
        .target(
            name: "NativeLoaderPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor"),
                .product(name: "Lottie", package: "lottie-spm"),
                .product(name: "CapgoNativeSurfaceCore", package: "capacitor-native-surface"), // native-surface (configured by sync hook)
                .product(name: "CapgoCapacitorNativeSurface", package: "capacitor-native-surface"), // native-surface (configured by sync hook)
            ],
            path: "ios/Sources/NativeLoaderPlugin"),
        .testTarget(
            name: "NativeLoaderPluginTests",
            dependencies: [
                "NativeLoaderPlugin",
                .product(name: "CapgoNativeSurfaceCore", package: "capacitor-native-surface"), // native-surface (configured by sync hook)
            ],
            path: "ios/Tests/NativeLoaderPluginTests")
    ]
)
