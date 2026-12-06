import XCTest
@testable import NativeLoaderPlugin

class NativeLoaderTests: XCTestCase {
    func testInitialStateIsHidden() {
        let state = NativeLoader.shared.getState()

        XCTAssertFalse(state.0)
        XCTAssertEqual([], state.1)
    }
}
