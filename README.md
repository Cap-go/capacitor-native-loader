# @capgo/capacitor-native-loader

<a href="https://capgo.app/?ref=plugin_native_loader"><img src="https://capgo.app/readme-banner.svg?repo=Cap-go/capacitor-native-loader" alt="Capgo - Build Capacitor apps with AI, ship updates instantly" /></a>

<div align="center">
  <p><b>Capgo</b>: push fixes to your Capacitor users in minutes, build signed iOS and Android apps without a Mac, and roll back in one click.</p>
  <h2><a href="https://capgo.app/register/?ref=plugin_native_loader">➡️ Get started for free</a></h2>
  <p>14-day free trial</p>
</div>

> 🤖 **Building with an AI coding agent?** Install [Capgo skills](https://capgo.app/skills/?ref=plugin_native_loader) so Claude Code, Codex, Cursor, Copilot, or Gemini CLI know how to install and use `@capgo/capacitor-native-loader` in your Capacitor app: `npx skills add Cap-go/capgo-skills`. Then ask your agent: *"Add @capgo/capacitor-native-loader to my Capacitor app and wire it up."* [Agent setup guides](https://capgo.app/agents/?ref=plugin_native_loader) · [Hosted MCP](https://capgo.app/docs/ai/mcp/?ref=plugin_native_loader)

Native animated loaders for Capacitor apps. Render loaders above the WebView with platform-native SwiftUI, Android Canvas, Lottie, or image assets, while optionally resizing/insetting the WebView so native loading states can share space with web content.

## Built and maintained with AI

We build, improve and fix our plugins with heavy use of AI, so issues usually get fixed in under a day and pull requests get feedback the same day. A human still reviews, tests and merges 50+ pull requests daily.

- Most plugin issues get a fix pull request the same day, often within a couple of hours, and are usually resolved in one to two days.
- Every pull request goes through our AI review system, usually within minutes.
- Our AI pre-checks tests, code review, conventions and security, then a human reviews, tests and merges.
- A human, Martin, reviews, tests and merges 50+ pull requests every day.
- In the last 90 days, 95% of plugin issues were resolved.

[Learn more about how we build with AI](https://capgo.app/docs/plugins/ai-engineering/)

## Features

- **Foldable ready**: tested on iPhone Duo and Pixel 9 Pro Fold. See [Foldables, tablets and split screen](#foldables-tablets-and-split-screen).
- Native loader styles: `siri`, `siri-v2`, `chrome`, `orbit`, `ring`, `pulse`, `dots`, `bars`, `wave`, `halo`, and `around`.
- Asset loaders: native Lottie JSON and native image views from bundled assets, file URLs, remote URLs, or data URLs.
- Placements: center, top, bottom, left, right, fullscreen, around the screen, or custom frame.
- Transparent overlays with pass-through, blocking, or loader-only touch handling.
- WebView layout control: resize or inset the Capacitor WebView while a loader is visible, then restore it on hide.
- Public native API: call `NativeLoader.shared` from Swift or `NativeLoader.show(...)` from Kotlin/Java plugins without going through JavaScript.
- Reduced-motion aware native animations.

## Preview

| Loader | Demo | Loader | Demo |
| ------ | ---- | ------ | ---- |
| Siri | ![Siri loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/siri.webp) | Siri v2 | ![Siri v2 edge loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/siri-v2.webp) |
| Chrome top | ![Chrome top loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/chrome.webp) | Ring | ![Ring loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/ring.webp) |
| Dots | ![Dots loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/dots.webp) | Bars | ![Bars loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/bars.webp) |
| Wave | ![Wave loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/wave.webp) | Orbit | ![Orbit loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/orbit.webp) |
| Pulse | ![Pulse loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/pulse.webp) | Halo | ![Halo loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/halo.webp) |
| Around | ![Around loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/around.webp) | Lottie | ![Lottie loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/lottie.webp) |
| Image | ![Image loader](https://raw.githubusercontent.com/Cap-go/capacitor-native-loader/main/docs/previews/image.webp) |  |  |

Regenerate previews with:

```bash
bun run previews
```

The preview clips are captured from the example app running in a real simulator/emulator and sliced into WebP demos.

## Foldables, tablets and split screen

The built-in placements (`center`, `fullscreen`, `around` and the edge placements) stay correctly sized across fold, unfold and rotation. For card-style loaders, a `custom` placement keeps the `frame` you pass, so update it after the window changes size. On iOS and Android, the `chrome` and `siri-v2` styles always draw around the screen edges and ignore `frame`, so they follow the window on their own; on web, `custom` applies `frame` to their wrapper too, so update it there as well. Built-in placements ignore any `frame` left over from an earlier `custom` placement.

- **iPhone Duo**: tested on the iPhone Duo simulator (iOS 27.2) on the folded cover screen, the unfolded inner screen, and through a live fold and unfold.
- **Android foldables**: tested on a Pixel 9 Pro Fold emulator (Android 16) folded, unfolded and through a live fold. The loader overlay stays up through the fold and re-lays out to the new size, as long as your activity declares the fold and rotation `configChanges` (`orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|navigation|density`, the fold-related entries of the current Capacitor app template, which also lists `locale|uiMode`; only add `uiMode` if your app handles theme changes itself, and check projects created from older templates for missing entries). If the activity is recreated instead, the loader is removed with it; show it again.

## Install

You can use our AI-Assisted Setup to install the plugin. Add the Capgo skills to your AI tool using the following command:

```bash
npx skills add https://github.com/cap-go/capacitor-skills --skill capacitor-plugins
```

Then use the following prompt:

```text
Use the `capacitor-plugins` skill from `cap-go/capacitor-skills` to install the `@capgo/capacitor-native-loader` plugin in my project.
```

If you prefer Manual Setup, install the plugin by running the following commands and follow the platform-specific instructions below:

```bash
bun add @capgo/capacitor-native-loader
bunx cap sync
```

Fullscreen loaders work out of the box. For embedded DOM loaders (`NativeLoaderSurface`), turn on Native Surface in your Capacitor config, then sync. Nothing else to install or edit: the sync hook adds the native code on iOS (Swift Package Manager) and Android. Fullscreen-only apps leave it off and ship no extra code.

```ts
import type { CapacitorConfig } from '@capacitor/cli';
import type { NativeLoaderConfig } from '@capgo/capacitor-native-loader';

const config: CapacitorConfig = {
  plugins: {
    NativeLoader: {
      nativeSurface: true,
    } satisfies NativeLoaderConfig,
  },
};

export default config;
```

```sh
bunx cap sync
```

On iOS the sync hook configures Swift Package Manager, the Capacitor 9 default. CocoaPods apps opt in by hand: add the `Surface` subspec and Native Surface to `ios/App/Podfile`, outside the generated `capacitor_pods` block, then run `bunx cap sync ios`:

```ruby
target 'App' do
  capacitor_pods
  pod 'CapgoCapacitorNativeLoader/Surface', :path => '../../node_modules/@capgo/capacitor-native-loader'
  pod 'CapgoCapacitorNativeSurface', :path => '../../node_modules/@capgo/capacitor-native-surface'
end
```

### Upgrading from an app-installed Native Surface

Earlier versions asked apps to install `@capgo/capacitor-native-surface` themselves. Remove it from your app's dependencies, or upgrade it to 9.1.0 or later: 9.0.x lacks the registration API this plugin calls. Embedded loaders now rely on `plugins.NativeLoader.nativeSurface: true` as shown above, so set it rather than counting on the direct dependency. The flag keeps Native Surface out of the build only when the app does not list it itself. Then run `bunx cap sync`.

## Usage

```typescript
import { NativeLoader } from '@capgo/capacitor-native-loader';

const { id } = await NativeLoader.show({
  style: 'siri',
  placement: 'fullscreen',
  message: 'Preparing update',
  colors: ['#71f6ff', '#8b5cf6', '#ff4ecd', '#fff7ad'],
  scrimColor: 'rgba(3, 7, 18, 0.42)',
  interactionMode: 'block',
  accessibilityLabel: 'Preparing update',
});

await NativeLoader.hide({ id });
```

## Avoiding Loader Flashes

Fast operations should not flash a loader. `showDelay` waits before the loader appears (a `hide` call during the delay cancels it, so nothing is shown), and `minVisibleDuration` keeps a loader that did appear on screen long enough to read instead of blinking out. Both default to `0`, so existing calls behave exactly as before.

```typescript
const { id } = await NativeLoader.show({
  message: 'Saving',
  showDelay: 200, // nothing appears if the work finishes within 200ms
  minVisibleDuration: 500, // once visible, stay at least 500ms
});

try {
  await save();
} finally {
  await NativeLoader.hide({ id }); // resolves immediately; the dismissal may be deferred
}
```

## Motion And Accessibility

- Loaders fade in with a strong ease-out (220ms) and fade out faster (160ms). Card loaders also scale from 96%; the scrim only fades.
- With the system reduce-motion setting on, the default `reducedMotion: 'system'` stops spinning and bouncing (Lottie included) and keeps a gentle opacity pulse on iOS and web. On Android, where the setting removes animations, loaders are static.
- The loader is announced by VoiceOver, TalkBack and web screen readers with `accessibilityLabel`, falling back to `message`, then `Loading`. Determinate loaders also expose their progress.
- `interactionMode: 'block'` also hides the content behind the loader from VoiceOver and TalkBack, and makes it inert for keyboard and screen reader users on web.

## WebView Resize

```typescript
const loader = await NativeLoader.show({
  style: 'bars',
  placement: 'bottom',
  message: 'Uploading',
  webView: {
    mode: 'resize',
    insets: { bottom: 96 },
    restoreOnHide: true,
  },
});

await NativeLoader.setProgress({ id: loader.id, progress: 0.72 });
await NativeLoader.hide({ id: loader.id });
```

## Chrome-Style Top Progress

```typescript
const loader = await NativeLoader.show({
  style: 'chrome',
  placement: 'top',
  colors: ['#4285f4', '#34a853', '#fbbc05', '#ea4335'],
  thickness: 4,
  interactionMode: 'passThrough',
  webView: {
    mode: 'resize',
    insets: { top: 12 },
    restoreOnHide: true,
  },
});

await NativeLoader.hide({ id: loader.id, restoreWebView: true });
```

## Lottie And Image Assets

```typescript
await NativeLoader.show({
  style: 'lottie',
  asset: {
    source: 'loader.json',
    type: 'lottie',
    loop: true,
    speed: 1,
  },
});

await NativeLoader.show({
  style: 'image',
  asset: {
    source: 'file:///var/mobile/Containers/Data/loader.webp',
    type: 'image',
  },
});
```

## Embedded DOM Loaders (Native Surface)

Embed 60fps native animated loaders directly inside any DOM card, button, or skeleton container without blocking fullscreen overlays. Requires `plugins.NativeLoader.nativeSurface: true` in your Capacitor config (see Install).

### Mode A: GPU-to-Canvas Transparent Loader (`producer: 'native-loader'`)

Streams native frames with stacked RGB+Alpha transparency (`alpha: true` by default) directly into a `<canvas>`, with a Canvas2D fallback on web:

```typescript
import { NativeLoaderSurface } from '@capgo/capacitor-native-loader';

// Set both CSS dimensions to control the layout independently of the high-DPI bitmap.
const canvas = document.querySelector<HTMLCanvasElement>('#card-loader')!;
canvas.style.width = '100%';
canvas.style.height = '160px';
const loader = new NativeLoaderSurface(canvas, {
  style: 'ring', // 'spinner' | 'ring' | 'pulse' | 'dots' | 'bars' | 'orbit' | 'wave' | 'halo' | 'siri'
  accentColor: '#38bdf8',
  secondaryColor: '#8b5cf6',
  text: 'Syncing...',
  alpha: true,
});

await loader.start();
await loader.setProgress(0.65);
await loader.setStyle('bars', { text: 'Uploading...' });
await loader.setProgress(null); // back to indeterminate
await loader.stop();
```

By default, `useWorker: false` lets you call `stop()` and `start()` on the same canvas. With `useWorker: true`, supported browsers permanently transfer the canvas to a worker. Create a new canvas and loader to restart.

Android fixes the encoder dimensions when streaming starts. Resizing the canvas scales the existing frames. To encode at the new resolution, stop the loader and start it again after resizing.

### Mode B: Native View Embedding (`viewType: 'native-loader-view'`)

Mount a real native `UIView` / Android `View` inside any DOM container using `mode: 'native-view'`:

```typescript
import { NativeLoaderSurface } from '@capgo/capacitor-native-loader';

const slot = document.querySelector<HTMLElement>('#button-loader')!;
const loader = new NativeLoaderSurface(slot, {
  mode: 'native-view',
  placement: 'same-layer',
  style: 'spinner',
  accentColor: '#ffffff',
});

await loader.start();
// Later:
await loader.stop();
```

## Native Calls

Swift:

```swift
import NativeLoaderPlugin

let id = NativeLoader.shared.show(options: [
    "style": "halo",
    "placement": "top",
    "message": "Syncing"
])

NativeLoader.shared.hide(id: id)
```

Kotlin:

```kotlin
import app.capgo.nativeloader.NativeLoader

val id = NativeLoader.show(activity, mapOf(
    "style" to "orbit",
    "placement" to "bottom",
    "message" to "Syncing"
))

NativeLoader.hide(id)
```

## Compatibility

| Plugin version | Capacitor compatibility | Maintained |
| -------------- | ----------------------- | ---------- |
| v9.*.* | v9.*.* | Yes |
| v8.*.* | v8.*.* | On demand |
| v7.*.* | v7.*.* | On demand |
| v6.*.* | v6.*.* | On demand |

## Migrating from v8 to v9

v9 of `@capgo/capacitor-native-loader` targets Capacitor 9. Update Capacitor and this plugin together, then sync the native projects:

```bash
npm install @capacitor/core@^9.0.0 @capacitor/cli@^9.0.0 @capacitor/ios@^9.0.0 @capacitor/android@^9.0.0 @capgo/capacitor-native-loader@^9.0.0
npx cap sync
```

Capacitor 9 needs Node.js 24+, iOS 16+ (Xcode 27) and Android minSdk 26 / compileSdk 37. Follow the official [Capacitor 9 update guide](https://capacitorjs.com/docs/updating/9-0) for the app side changes.

No plugin API was removed: the JavaScript API of v9 is the same as v8.

## Platform Notes

- iOS uses SwiftUI for built-in loaders and `lottie-spm` / `lottie-ios` for Lottie assets.
- Android uses custom Canvas views for built-in loaders and Airbnb Lottie for Lottie assets.
- Web has a CSS fallback for local demos and browser-based development.
- No permissions are required.

## Links

- Docs: https://capgo.app/docs/plugins/native-loader/
- Tutorial: https://capgo.app/plugins/capacitor-native-loader/
- Repository: https://github.com/Cap-go/capacitor-native-loader

## API

<docgen-index>

* [`configure(...)`](#configure)
* [`show(...)`](#show)
* [`update(...)`](#update)
* [`setProgress(...)`](#setprogress)
* [`hide(...)`](#hide)
* [`hideAll(...)`](#hideall)
* [`setWebViewLayout(...)`](#setwebviewlayout)
* [`resetWebViewLayout(...)`](#resetwebviewlayout)
* [`getState()`](#getstate)
* [`getPluginVersion()`](#getpluginversion)
* [Interfaces](#interfaces)
* [Type Aliases](#type-aliases)

</docgen-index>

<docgen-api>
<!--Update the source file JSDoc comments and rerun docgen to update the docs below-->

Native loader controller.

### configure(...)

```typescript
configure(options: NativeLoaderConfigureOptions) => Promise<void>
```

Configure defaults used by future `show` calls.

| Param         | Type                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloaderconfigureoptions">NativeLoaderConfigureOptions</a></code> |

--------------------


### show(...)

```typescript
show(options?: NativeLoaderShowOptions | undefined) => Promise<NativeLoaderShowResult>
```

Show a native loader.

| Param         | Type                                                                        |
| ------------- | --------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloadershowoptions">NativeLoaderShowOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#nativeloadershowresult">NativeLoaderShowResult</a>&gt;</code>

--------------------


### update(...)

```typescript
update(options: NativeLoaderUpdateOptions) => Promise<void>
```

Update an existing native loader.

| Param         | Type                                                                            |
| ------------- | ------------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloaderupdateoptions">NativeLoaderUpdateOptions</a></code> |

--------------------


### setProgress(...)

```typescript
setProgress(options: NativeLoaderProgressOptions) => Promise<void>
```

Update determinate progress for a visible loader.

| Param         | Type                                                                                |
| ------------- | ----------------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloaderprogressoptions">NativeLoaderProgressOptions</a></code> |

--------------------


### hide(...)

```typescript
hide(options?: NativeLoaderHideOptions | undefined) => Promise<void>
```

Hide one loader.

| Param         | Type                                                                        |
| ------------- | --------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloaderhideoptions">NativeLoaderHideOptions</a></code> |

--------------------


### hideAll(...)

```typescript
hideAll(options?: NativeLoaderHideOptions | undefined) => Promise<void>
```

Hide every visible loader.

| Param         | Type                                                                        |
| ------------- | --------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloaderhideoptions">NativeLoaderHideOptions</a></code> |

--------------------


### setWebViewLayout(...)

```typescript
setWebViewLayout(options: NativeLoaderWebViewLayout) => Promise<void>
```

Apply a native WebView layout change without showing a loader.

| Param         | Type                                                                            |
| ------------- | ------------------------------------------------------------------------------- |
| **`options`** | <code><a href="#nativeloaderwebviewlayout">NativeLoaderWebViewLayout</a></code> |

--------------------


### resetWebViewLayout(...)

```typescript
resetWebViewLayout(options?: { animated?: boolean | undefined; } | undefined) => Promise<void>
```

Restore the WebView layout captured before `setWebViewLayout` or `show`.

| Param         | Type                                 |
| ------------- | ------------------------------------ |
| **`options`** | <code>{ animated?: boolean; }</code> |

--------------------


### getState()

```typescript
getState() => Promise<NativeLoaderStateResult>
```

Read current loader state.

**Returns:** <code>Promise&lt;<a href="#nativeloaderstateresult">NativeLoaderStateResult</a>&gt;</code>

--------------------


### getPluginVersion()

```typescript
getPluginVersion() => Promise<PluginVersionResult>
```

Returns the platform implementation version marker.

**Returns:** <code>Promise&lt;<a href="#pluginversionresult">PluginVersionResult</a>&gt;</code>

--------------------


### Interfaces


#### NativeLoaderConfigureOptions

Global defaults applied to future `show` calls.

| Prop           | Type                                                                        | Description           |
| -------------- | --------------------------------------------------------------------------- | --------------------- |
| **`defaults`** | <code><a href="#nativeloadershowoptions">NativeLoaderShowOptions</a></code> | Default show options. |


#### NativeLoaderShowOptions

Loader display options.

| Prop                     | Type                                                                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Default        |
| ------------------------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **`id`**                 | <code>string</code>                                                                     | Stable loader id. A generated id is returned when omitted.                                                                                                                                                                                                                                                                                                                                                                                                                         |                |
| **`style`**              | <code><a href="#nativeloaderstyle">NativeLoaderStyle</a></code>                         | Built-in style or asset renderer. Defaults to `siri`.                                                                                                                                                                                                                                                                                                                                                                                                                              |                |
| **`placement`**          | <code><a href="#nativeloaderplacement">NativeLoaderPlacement</a></code>                 | Native window placement. Defaults to `center`.                                                                                                                                                                                                                                                                                                                                                                                                                                     |                |
| **`frame`**              | <code><a href="#nativeloaderframe">NativeLoaderFrame</a></code>                         | Custom frame used when `placement` is `custom`.                                                                                                                                                                                                                                                                                                                                                                                                                                    |                |
| **`message`**            | <code>string</code>                                                                     | Optional loading message shown below or near the loader.                                                                                                                                                                                                                                                                                                                                                                                                                           |                |
| **`size`**               | <code>number</code>                                                                     | Loader size in points / CSS pixels. Defaults to `96`.                                                                                                                                                                                                                                                                                                                                                                                                                              |                |
| **`thickness`**          | <code>number</code>                                                                     | Thickness for ring, edge, and progress loaders. Defaults to `5`.                                                                                                                                                                                                                                                                                                                                                                                                                   |                |
| **`duration`**           | <code>number</code>                                                                     | Animation duration in milliseconds for one cycle. Defaults vary by style.                                                                                                                                                                                                                                                                                                                                                                                                          |                |
| **`speed`**              | <code>number</code>                                                                     | Animation speed multiplier. Defaults to `1`.                                                                                                                                                                                                                                                                                                                                                                                                                                       |                |
| **`progress`**           | <code>number</code>                                                                     | Determinate progress from `0` to `1`. Omit for indeterminate loaders.                                                                                                                                                                                                                                                                                                                                                                                                              |                |
| **`colors`**             | <code>string[]</code>                                                                   | Loader colors. Built-in loaders use the first colors as gradient stops.                                                                                                                                                                                                                                                                                                                                                                                                            |                |
| **`backgroundColor`**    | <code>string</code>                                                                     | Container background color.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |                |
| **`scrimColor`**         | <code>string</code>                                                                     | Fullscreen scrim color. Used by `fullscreen` and `around` placements when set.                                                                                                                                                                                                                                                                                                                                                                                                     |                |
| **`cornerRadius`**       | <code>number</code>                                                                     | Corner radius for the floating container. Defaults to `24`.                                                                                                                                                                                                                                                                                                                                                                                                                        |                |
| **`blurRadius`**         | <code>number</code>                                                                     | Native blur radius where supported. Defaults to `0`.                                                                                                                                                                                                                                                                                                                                                                                                                               |                |
| **`autoHide`**           | <code>number</code>                                                                     | Hide automatically after this many milliseconds.                                                                                                                                                                                                                                                                                                                                                                                                                                   |                |
| **`showDelay`**          | <code>number</code>                                                                     | Wait this many milliseconds before the loader appears. Defaults to `0`. If `hide` is called before the delay elapses, the loader never appears, so quick operations do not flash a loader. Touch blocking, the WebView layout change and the accessibility announcement also start only once the loader is visible, and `getState` reports the loader from then on. A value around `200` works well for most operations.                                                           | <code>0</code> |
| **`minVisibleDuration`** | <code>number</code>                                                                     | Once visible, keep the loader on screen for at least this many milliseconds. Defaults to `0`. A `hide` call that arrives earlier is deferred until the minimum time has passed, which avoids a loader that blinks in and out. `hide` still resolves immediately. Pass `animated: false` to `hide` together with a `0` value here when the loader must disappear at once. A value around `500` pairs well with `showDelay: 200`.                                                    | <code>0</code> |
| **`interactionMode`**    | <code><a href="#nativeloaderinteractionmode">NativeLoaderInteractionMode</a></code>     | Touch handling for the overlay. Defaults to `passThrough` unless `scrimColor` is set. `block` also hides the content behind the loader from VoiceOver, TalkBack and keyboard navigation (web) while the loader is visible.                                                                                                                                                                                                                                                         |                |
| **`reducedMotion`**      | <code><a href="#nativeloaderreducedmotionmode">NativeLoaderReducedMotionMode</a></code> | Reduced motion behavior. Defaults to `system`. - `system`: when the platform reduced-motion setting is on, built-in and Lottie loaders stop moving. iOS and web keep a gentle opacity pulse; Android, where the setting removes animations, shows a static loader. - `pause`: always show a static loader. - `slow`: keep the motion at about a third of the speed when reduced motion is on (Android: always). - `ignore`: animate normally regardless of the setting (web, iOS). |                |
| **`accessibilityLabel`** | <code>string</code>                                                                     | Accessibility label announced when the loader appears and exposed to VoiceOver / TalkBack / screen readers. Defaults to `message`, then `Loading`.                                                                                                                                                                                                                                                                                                                                 |                |
| **`asset`**              | <code><a href="#nativeloaderasset">NativeLoaderAsset</a></code>                         | Asset configuration for `lottie` and `image` loaders.                                                                                                                                                                                                                                                                                                                                                                                                                              |                |
| **`webView`**            | <code><a href="#nativeloaderwebviewlayout">NativeLoaderWebViewLayout</a></code>         | Optional native WebView layout mutation while the loader is visible.                                                                                                                                                                                                                                                                                                                                                                                                               |                |


#### NativeLoaderFrame

Absolute frame in CSS pixels / device-independent points.

| Prop         | Type                | Description   |
| ------------ | ------------------- | ------------- |
| **`x`**      | <code>number</code> | Left offset.  |
| **`y`**      | <code>number</code> | Top offset.   |
| **`width`**  | <code>number</code> | Frame width.  |
| **`height`** | <code>number</code> | Frame height. |


#### NativeLoaderAsset

Native file, bundled asset, remote URL, or data URL used by `lottie` and `image` loaders.

| Prop           | Type                                                                    | Description                                                                                                                                                                                                                        |
| -------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`source`**   | <code>string</code>                                                     | Asset path or URL. Supported forms: - app bundle asset name, for example `loader.json` - `file://` URL - `https://` or `http://` URL - `data:application/json;base64,...` for Lottie JSON - `data:image/...;base64,...` for images |
| **`type`**     | <code><a href="#nativeloaderassettype">NativeLoaderAssetType</a></code> | Explicit asset type. Defaults to the current loader `style`.                                                                                                                                                                       |
| **`loop`**     | <code>boolean</code>                                                    | Repeat asset animation. Defaults to `true`. Lottie assets loop their composition. Image assets loop their native rotation.                                                                                                         |
| **`speed`**    | <code>number</code>                                                     | Asset animation speed multiplier. Defaults to `1`. Applies to Lottie playback speed and image rotation speed.                                                                                                                      |
| **`autoPlay`** | <code>boolean</code>                                                    | Start asset animation immediately. Defaults to `true`. For image assets, this starts the native rotation loader.                                                                                                                   |


#### NativeLoaderWebViewLayout

Native WebView layout mutation.

| Prop                | Type                                                                        | Description                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`mode`**          | <code><a href="#nativeloaderwebviewmode">NativeLoaderWebViewMode</a></code> | Layout mode. `resize` changes the native WebView frame/margins. `inset` changes scroll content inset/padding where the platform supports it. `none` leaves the WebView untouched.               |
| **`insets`**        | <code><a href="#nativeloaderinsets">NativeLoaderInsets</a></code>           | Insets applied in `resize` or `inset` mode.                                                                                                                                                     |
| **`frame`**         | <code><a href="#nativeloaderframe">NativeLoaderFrame</a></code>             | Replace the WebView frame instead of using insets. Used only by iOS and by Android parents that support absolute layout params.                                                                 |
| **`restoreOnHide`** | <code>boolean</code>                                                        | Restore the previous WebView layout when the loader is hidden. Defaults to `true`.                                                                                                              |
| **`animated`**      | <code>boolean</code>                                                        | Animate the layout change where the platform supports it. Defaults to `true`. On web the padding change is always applied in one step to avoid re-running page layout on every animation frame. |


#### NativeLoaderInsets

Insets in CSS pixels / device-independent points.

| Prop         | Type                | Description   |
| ------------ | ------------------- | ------------- |
| **`top`**    | <code>number</code> | Top inset.    |
| **`right`**  | <code>number</code> | Right inset.  |
| **`bottom`** | <code>number</code> | Bottom inset. |
| **`left`**   | <code>number</code> | Left inset.   |


#### NativeLoaderShowResult

Show result.

| Prop     | Type                | Description                                                         |
| -------- | ------------------- | ------------------------------------------------------------------- |
| **`id`** | <code>string</code> | Loader id that can be passed to `update`, `setProgress`, or `hide`. |


#### NativeLoaderUpdateOptions

Update an existing loader. Any omitted property keeps its current value.

| Prop     | Type                | Description          |
| -------- | ------------------- | -------------------- |
| **`id`** | <code>string</code> | Loader id to update. |


#### NativeLoaderProgressOptions

Progress update options.

| Prop           | Type                | Description                                                             |
| -------------- | ------------------- | ----------------------------------------------------------------------- |
| **`id`**       | <code>string</code> | Loader id. When omitted, the top-most/current loader receives progress. |
| **`progress`** | <code>number</code> | Determinate progress from `0` to `1`.                                   |


#### NativeLoaderHideOptions

Hide options.

| Prop                 | Type                 | Description                                                     |
| -------------------- | -------------------- | --------------------------------------------------------------- |
| **`id`**             | <code>string</code>  | Loader id. When omitted, the top-most/current loader is hidden. |
| **`animated`**       | <code>boolean</code> | Animate dismissal. Defaults to `true`.                          |
| **`restoreWebView`** | <code>boolean</code> | Restore WebView layout immediately. Defaults to `true`.         |


#### NativeLoaderStateResult

Current loader state.

| Prop          | Type                  | Description                               |
| ------------- | --------------------- | ----------------------------------------- |
| **`showing`** | <code>boolean</code>  | Whether at least one loader is visible.   |
| **`ids`**     | <code>string[]</code> | Visible loader ids from oldest to newest. |


#### PluginVersionResult

Plugin version response payload.

| Prop          | Type                | Description                               |
| ------------- | ------------------- | ----------------------------------------- |
| **`version`** | <code>string</code> | Native/web implementation version string. |


### Type Aliases


#### NativeLoaderStyle

Built-in native loader renderer.

- `siri`: blurred, rotating multi-orb loader inspired by assistant listening UI.
- `siri-v2`: full-screen Siri-style color motion around the screen edge.
- `chrome`: full-width top edge progress bar inspired by browser page loading UI.
- `orbit`: dots orbiting a transparent center.
- `ring`: rotating stroked ring.
- `pulse`: expanding translucent ripples.
- `dots`: three bouncing dots.
- `bars`: equalizer-style vertical bars.
- `wave`: flowing horizontal wave.
- `halo`: glowing radial halo.
- `lottie`: native Lottie JSON animation from `asset`.
- `image`: native image view from `asset`, rotating when `autoPlay` is enabled.

<code>'siri' | 'siri-v2' | 'chrome' | 'orbit' | 'ring' | 'pulse' | 'dots' | 'bars' | 'wave' | 'halo' | 'lottie' | 'image'</code>


#### NativeLoaderPlacement

Where the loader is anchored in the native window.

<code>'center' | 'top' | 'bottom' | 'left' | 'right' | 'fullscreen' | 'around' | 'custom'</code>


#### NativeLoaderInteractionMode

How the native overlay handles pointer/touch input while the loader is visible.

<code>'passThrough' | 'block' | 'loaderOnly'</code>


#### NativeLoaderReducedMotionMode

How platform reduced-motion settings affect animated loaders.

<code>'system' | 'pause' | 'slow' | 'ignore'</code>


#### NativeLoaderAssetType

Loader asset type.

<code>'lottie' | 'image'</code>


#### NativeLoaderWebViewMode

How to alter the Capacitor WebView while a loader is visible.

<code>'none' | 'resize' | 'inset'</code>

</docgen-api>
