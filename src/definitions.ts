import type { NativeSurfaceClientOptions, NativeViewPlacement } from '@capgo/capacitor-native-surface';

/**
 * Capacitor config for `plugins.NativeLoader`.
 */
export interface NativeLoaderConfig {
  /**
   * Compile in the embedded DOM loaders (`NativeLoaderSurface`, built on Native Surface).
   * Disabled by default. Run `bunx cap sync` and rebuild the native app after changing it.
   * Nothing else to install: the sync hook adds the native code on iOS and Android.
   * @default false
   */
  nativeSurface?: boolean;
}

/**
 * Built-in native loader renderer.
 *
 * - `siri`: blurred, rotating multi-orb loader inspired by assistant listening UI.
 * - `siri-v2`: full-screen Siri-style color motion around the screen edge.
 * - `chrome`: full-width top edge progress bar inspired by browser page loading UI.
 * - `orbit`: dots orbiting a transparent center.
 * - `ring`: rotating stroked ring.
 * - `pulse`: expanding translucent ripples.
 * - `dots`: three bouncing dots.
 * - `bars`: equalizer-style vertical bars.
 * - `wave`: flowing horizontal wave.
 * - `halo`: glowing radial halo.
 * - `lottie`: native Lottie JSON animation from `asset`.
 * - `image`: native image view from `asset`, rotating when `autoPlay` is enabled.
 */
export type NativeLoaderStyle =
  | 'siri'
  | 'siri-v2'
  | 'chrome'
  | 'orbit'
  | 'ring'
  | 'pulse'
  | 'dots'
  | 'bars'
  | 'wave'
  | 'halo'
  | 'lottie'
  | 'image';

/**
 * Where the loader is anchored in the native window.
 */
export type NativeLoaderPlacement = 'center' | 'top' | 'bottom' | 'left' | 'right' | 'fullscreen' | 'around' | 'custom';

/**
 * How the native overlay handles pointer/touch input while the loader is visible.
 */
export type NativeLoaderInteractionMode = 'passThrough' | 'block' | 'loaderOnly';

/**
 * How platform reduced-motion settings affect animated loaders.
 */
export type NativeLoaderReducedMotionMode = 'system' | 'pause' | 'slow' | 'ignore';

/**
 * Loader asset type.
 */
export type NativeLoaderAssetType = 'lottie' | 'image';

/**
 * How to alter the Capacitor WebView while a loader is visible.
 */
export type NativeLoaderWebViewMode = 'none' | 'resize' | 'inset';

/**
 * Insets in CSS pixels / device-independent points.
 */
export interface NativeLoaderInsets {
  /**
   * Top inset.
   */
  top?: number;

  /**
   * Right inset.
   */
  right?: number;

  /**
   * Bottom inset.
   */
  bottom?: number;

  /**
   * Left inset.
   */
  left?: number;
}

/**
 * Absolute frame in CSS pixels / device-independent points.
 */
export interface NativeLoaderFrame {
  /**
   * Left offset.
   */
  x: number;

  /**
   * Top offset.
   */
  y: number;

  /**
   * Frame width.
   */
  width: number;

  /**
   * Frame height.
   */
  height: number;
}

/**
 * Native file, bundled asset, remote URL, or data URL used by `lottie` and `image` loaders.
 */
export interface NativeLoaderAsset {
  /**
   * Asset path or URL.
   *
   * Supported forms:
   * - app bundle asset name, for example `loader.json`
   * - `file://` URL
   * - `https://` or `http://` URL
   * - `data:application/json;base64,...` for Lottie JSON
   * - `data:image/...;base64,...` for images
   */
  source: string;

  /**
   * Explicit asset type. Defaults to the current loader `style`.
   */
  type?: NativeLoaderAssetType;

  /**
   * Repeat asset animation. Defaults to `true`.
   *
   * Lottie assets loop their composition. Image assets loop their native rotation.
   */
  loop?: boolean;

  /**
   * Asset animation speed multiplier. Defaults to `1`.
   *
   * Applies to Lottie playback speed and image rotation speed.
   */
  speed?: number;

  /**
   * Start asset animation immediately. Defaults to `true`.
   *
   * For image assets, this starts the native rotation loader.
   */
  autoPlay?: boolean;
}

/**
 * Native WebView layout mutation.
 */
export interface NativeLoaderWebViewLayout {
  /**
   * Layout mode.
   *
   * `resize` changes the native WebView frame/margins. `inset` changes scroll
   * content inset/padding where the platform supports it. `none` leaves the
   * WebView untouched.
   */
  mode?: NativeLoaderWebViewMode;

  /**
   * Insets applied in `resize` or `inset` mode.
   */
  insets?: NativeLoaderInsets;

  /**
   * Replace the WebView frame instead of using insets. Used only by iOS and
   * by Android parents that support absolute layout params.
   */
  frame?: NativeLoaderFrame;

  /**
   * Restore the previous WebView layout when the loader is hidden. Defaults to `true`.
   */
  restoreOnHide?: boolean;

  /**
   * Animate the layout change where the platform supports it. Defaults to `true`.
   *
   * On web the padding change is always applied in one step to avoid
   * re-running page layout on every animation frame.
   */
  animated?: boolean;
}

/**
 * Loader display options.
 */
export interface NativeLoaderShowOptions {
  /**
   * Stable loader id. A generated id is returned when omitted.
   */
  id?: string;

  /**
   * Built-in style or asset renderer. Defaults to `siri`.
   */
  style?: NativeLoaderStyle;

  /**
   * Native window placement. Defaults to `center`.
   */
  placement?: NativeLoaderPlacement;

  /**
   * Custom frame used when `placement` is `custom`.
   */
  frame?: NativeLoaderFrame;

  /**
   * Optional loading message shown below or near the loader.
   */
  message?: string;

  /**
   * Loader size in points / CSS pixels. Defaults to `96`.
   */
  size?: number;

  /**
   * Thickness for ring, edge, and progress loaders. Defaults to `5`.
   */
  thickness?: number;

  /**
   * Animation duration in milliseconds for one cycle. Defaults vary by style.
   */
  duration?: number;

  /**
   * Animation speed multiplier. Defaults to `1`.
   */
  speed?: number;

  /**
   * Determinate progress from `0` to `1`. Omit for indeterminate loaders.
   */
  progress?: number;

  /**
   * Loader colors. Built-in loaders use the first colors as gradient stops.
   */
  colors?: string[];

  /**
   * Container background color.
   */
  backgroundColor?: string;

  /**
   * Fullscreen scrim color. Used by `fullscreen` and `around` placements when set.
   */
  scrimColor?: string;

  /**
   * Corner radius for the floating container. Defaults to `24`.
   */
  cornerRadius?: number;

  /**
   * Native blur radius where supported. Defaults to `0`.
   */
  blurRadius?: number;

  /**
   * Hide automatically after this many milliseconds.
   */
  autoHide?: number;

  /**
   * Wait this many milliseconds before the loader appears. Defaults to `0`.
   *
   * If `hide` is called before the delay elapses, the loader never appears,
   * so quick operations do not flash a loader. Touch blocking, the WebView
   * layout change and the accessibility announcement also start only once
   * the loader is visible, and `getState` reports the loader from then on.
   * A value around `200` works well for most operations.
   *
   * @default 0
   */
  showDelay?: number;

  /**
   * Once visible, keep the loader on screen for at least this many
   * milliseconds. Defaults to `0`.
   *
   * A `hide` call that arrives earlier is deferred until the minimum time has
   * passed, which avoids a loader that blinks in and out. `hide` still
   * resolves immediately. Pass `animated: false` to `hide` together with a
   * `0` value here when the loader must disappear at once. A value around
   * `500` pairs well with `showDelay: 200`.
   *
   * @default 0
   */
  minVisibleDuration?: number;

  /**
   * Touch handling for the overlay. Defaults to `passThrough` unless `scrimColor` is set.
   *
   * `block` also hides the content behind the loader from VoiceOver, TalkBack
   * and keyboard navigation (web) while the loader is visible.
   */
  interactionMode?: NativeLoaderInteractionMode;

  /**
   * Reduced motion behavior. Defaults to `system`.
   *
   * - `system`: when the platform reduced-motion setting is on, built-in and
   *   Lottie loaders stop moving. iOS and web keep a gentle opacity pulse;
   *   Android, where the setting removes animations, shows a static loader.
   * - `pause`: always show a static loader.
   * - `slow`: keep the motion at about a third of the speed when reduced
   *   motion is on (Android: always).
   * - `ignore`: animate normally regardless of the setting (web, iOS).
   */
  reducedMotion?: NativeLoaderReducedMotionMode;

  /**
   * Accessibility label announced when the loader appears and exposed to
   * VoiceOver / TalkBack / screen readers. Defaults to `message`, then `Loading`.
   */
  accessibilityLabel?: string;

  /**
   * Asset configuration for `lottie` and `image` loaders.
   */
  asset?: NativeLoaderAsset;

  /**
   * Optional native WebView layout mutation while the loader is visible.
   */
  webView?: NativeLoaderWebViewLayout;
}

/**
 * Update an existing loader. Any omitted property keeps its current value.
 */
export interface NativeLoaderUpdateOptions extends NativeLoaderShowOptions {
  /**
   * Loader id to update.
   */
  id: string;
}

/**
 * Hide options.
 */
export interface NativeLoaderHideOptions {
  /**
   * Loader id. When omitted, the top-most/current loader is hidden.
   */
  id?: string;

  /**
   * Animate dismissal. Defaults to `true`.
   */
  animated?: boolean;

  /**
   * Restore WebView layout immediately. Defaults to `true`.
   */
  restoreWebView?: boolean;
}

/**
 * Progress update options.
 */
export interface NativeLoaderProgressOptions {
  /**
   * Loader id. When omitted, the top-most/current loader receives progress.
   */
  id?: string;

  /**
   * Determinate progress from `0` to `1`.
   */
  progress: number;
}

/**
 * Global defaults applied to future `show` calls.
 */
export interface NativeLoaderConfigureOptions {
  /**
   * Default show options.
   */
  defaults?: NativeLoaderShowOptions;
}

/**
 * Show result.
 */
export interface NativeLoaderShowResult {
  /**
   * Loader id that can be passed to `update`, `setProgress`, or `hide`.
   */
  id: string;
}

/**
 * Current loader state.
 */
export interface NativeLoaderStateResult {
  /**
   * Whether at least one loader is visible.
   */
  showing: boolean;

  /**
   * Visible loader ids from oldest to newest.
   */
  ids: string[];
}

/**
 * Plugin version response payload.
 */
export interface PluginVersionResult {
  /**
   * Native/web implementation version string.
   */
  version: string;
}

/**
 * Native loader controller.
 */
export interface NativeLoaderPlugin {
  /**
   * Configure defaults used by future `show` calls.
   */
  configure(options: NativeLoaderConfigureOptions): Promise<void>;

  /**
   * Show a native loader.
   */
  show(options?: NativeLoaderShowOptions): Promise<NativeLoaderShowResult>;

  /**
   * Update an existing native loader.
   */
  update(options: NativeLoaderUpdateOptions): Promise<void>;

  /**
   * Update determinate progress for a visible loader.
   */
  setProgress(options: NativeLoaderProgressOptions): Promise<void>;

  /**
   * Hide one loader.
   */
  hide(options?: NativeLoaderHideOptions): Promise<void>;

  /**
   * Hide every visible loader.
   */
  hideAll(options?: NativeLoaderHideOptions): Promise<void>;

  /**
   * Apply a native WebView layout change without showing a loader.
   */
  setWebViewLayout(options: NativeLoaderWebViewLayout): Promise<void>;

  /**
   * Restore the WebView layout captured before `setWebViewLayout` or `show`.
   */
  resetWebViewLayout(options?: { animated?: boolean }): Promise<void>;

  /**
   * Read current loader state.
   */
  getState(): Promise<NativeLoaderStateResult>;

  /**
   * Returns the platform implementation version marker.
   */
  getPluginVersion(): Promise<PluginVersionResult>;
}

/**
 * Loader animation styles supported by embedded `NativeLoaderSurface`
 * (Mode A `producer: 'native-loader'` and Mode B `viewType: 'native-loader-view'`).
 */
export type NativeLoaderSurfaceStyle =
  | 'spinner'
  | 'ring'
  | 'pulse'
  | 'dots'
  | 'bars'
  | 'orbit'
  | 'wave'
  | 'halo'
  | 'siri';

/**
 * Rendering mode for `NativeLoaderSurface`.
 *
 * - `'canvas'` (default): Mode A GPU-to-Canvas hardware stream (`producer: 'native-loader'`) with stacked RGB+Alpha transparency.
 * - `'native-view'`: Mode B real native view hosting (`viewType: 'native-loader-view'`) via `NativeViewController`.
 */
export type NativeLoaderSurfaceMode = 'canvas' | 'native-view';

/**
 * Mutable visual properties for an embedded `NativeLoaderSurface`.
 */
export interface NativeLoaderSurfaceStyleOptions {
  /**
   * Primary accent color (CSS hex, `rgb(...)`, or `rgba(...)`).
   *
   * @default '#38bdf8'
   */
  accentColor?: string;

  /**
   * Secondary gradient color (CSS hex, `rgb(...)`, or `rgba(...)`).
   *
   * @default '#8b5cf6'
   */
  secondaryColor?: string;

  /**
   * Optional caption text drawn below the animated loader.
   */
  text?: string;

  /**
   * Caption text color.
   *
   * @default 'rgba(255, 255, 255, 0.95)'
   */
  textColor?: string;

  /**
   * Optional rounded container fill color. Defaults to transparent so the loader floats over any DOM card or button.
   */
  backgroundColor?: string;

  /**
   * Stroke thickness in pixels for ring, pulse, orbit, wave, and halo styles.
   */
  thickness?: number;

  /**
   * Animation speed multiplier (`0.1` to `8`).
   *
   * @default 1
   */
  speed?: number;

  /**
   * Determinate progress from `0` to `1`, or `null` for indeterminate animation.
   */
  progress?: number | null;
}

/**
 * Options passed to `NativeLoaderSurface.update()`.
 */
export interface NativeLoaderSurfaceUpdateOptions extends NativeLoaderSurfaceStyleOptions {
  /**
   * Embedded loader animation style.
   */
  style?: NativeLoaderSurfaceStyle;
}

/**
 * Configuration options for `NativeLoaderSurface`.
 */
export interface NativeLoaderSurfaceOptions
  extends Omit<NativeSurfaceClientOptions, 'producer'>, NativeLoaderSurfaceUpdateOptions {
  /**
   * Stream stacked RGB and alpha frames for transparent canvas rendering.
   * @default true
   */
  alpha?: boolean;

  /**
   * Decode Mode A frames in a worker where supported. Transferring control to
   * OffscreenCanvas is permanent. Use a fresh canvas and loader for each restart
   * when enabled. Android fixes encoder dimensions at startup, so restart after
   * resizing to encode at the new resolution.
   * @default false
   */
  useWorker?: boolean;

  /**
   * Forward canvas input events to the native producer.
   * @default false
   */
  forwardInput?: boolean;

  /**
   * Rendering mode: `'canvas'` (Mode A, default) or `'native-view'` (Mode B).
   *
   * @default 'canvas'
   */
  mode?: NativeLoaderSurfaceMode;

  /**
   * Mode B placement strategy when `mode` is `'native-view'`.
   *
   * @default 'same-layer'
   */
  placement?: NativeViewPlacement;

  /**
   * Optional scroll container element for Mode B `'same-layer'` attachment.
   */
  scrollContainer?: HTMLElement | null;
}
