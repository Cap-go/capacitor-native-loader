import UIKit
import XCTest
@testable import NativeLoaderPlugin

class NativeLoaderTests: XCTestCase {
    func testGetPluginVersion() {
        XCTAssertEqual("native", NativeLoader.shared.getPluginVersion())
    }

    func testInitialStateIsHidden() {
        let state = NativeLoader.shared.getState()

        XCTAssertFalse(state.0)
        XCTAssertEqual([], state.1)
    }

    func testResizeLayoutFollowsSuperviewSizeChanges() {
        let container = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        let webView = UIView(frame: container.bounds)
        container.addSubview(webView)
        let loader = NativeLoader.shared
        defer { loader.resetWebViewLayout(animated: false) }

        loader.setWebViewLayout(options: ["mode": "resize", "animated": false, "insets": ["bottom": 96]], webView: webView)
        XCTAssertTrue(loader.isTrackingWebViewLayout)
        XCTAssertEqual(webView.frame, CGRect(x: 0, y: 0, width: 400, height: 704))

        // UIKit resets the frame on a fold or rotation: the resize is re-applied.
        container.bounds = CGRect(x: 0, y: 0, width: 900, height: 600)
        webView.frame = container.bounds
        XCTAssertEqual(webView.frame, CGRect(x: 0, y: 0, width: 900, height: 504))
    }

    func testInsetModeStopsResizeTracking() {
        let container = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        let webView = UIView(frame: container.bounds)
        container.addSubview(webView)
        let loader = NativeLoader.shared
        defer { loader.resetWebViewLayout(animated: false) }

        loader.setWebViewLayout(options: ["mode": "resize", "animated": false, "insets": ["bottom": 96]], webView: webView)
        XCTAssertTrue(loader.isTrackingWebViewLayout)

        loader.setWebViewLayout(options: ["mode": "inset", "animated": false, "insets": ["bottom": 24]], webView: webView)
        XCTAssertFalse(loader.isTrackingWebViewLayout)

        // A later relayout is no longer overridden by the old resize frame.
        container.bounds = CGRect(x: 0, y: 0, width: 900, height: 600)
        webView.frame = container.bounds
        XCTAssertEqual(webView.frame, CGRect(x: 0, y: 0, width: 900, height: 600))
    }

    func testResetStopsResizeTracking() {
        let container = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        let webView = UIView(frame: container.bounds)
        container.addSubview(webView)
        let loader = NativeLoader.shared

        loader.setWebViewLayout(options: ["mode": "resize", "animated": false, "insets": ["top": 40]], webView: webView)
        XCTAssertTrue(loader.isTrackingWebViewLayout)

        container.bounds = CGRect(x: 0, y: 0, width: 900, height: 600)
        loader.resetWebViewLayout(animated: false)
        XCTAssertFalse(loader.isTrackingWebViewLayout)
        // The WebView filled its superview, so it is restored to the current size, not the pre-fold frame.
        XCTAssertEqual(webView.frame, CGRect(x: 0, y: 0, width: 900, height: 600))
    }
}
