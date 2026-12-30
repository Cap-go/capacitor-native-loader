import { Capacitor } from '@capacitor/core';
import type {
  NativeSurfaceClient,
  NativeViewController,
  SendSurfaceCommandResult,
} from '@capgo/capacitor-native-surface';

import type {
  NativeLoaderSurfaceMode,
  NativeLoaderSurfaceOptions,
  NativeLoaderSurfaceStyle,
  NativeLoaderSurfaceStyleOptions,
  NativeLoaderSurfaceUpdateOptions,
} from './definitions.js';
import { normalizeSurfaceStyle, WebLoaderSurfaceRenderer, type WebLoaderSurfaceState } from './surface-web-renderer.js';

function pinIntrinsicCanvasSize(canvas: HTMLCanvasElement): (() => void) | undefined {
  if (typeof window === 'undefined') return;
  const { style } = canvas;
  const inlineWidth = style.width;
  const inlineHeight = style.height;
  const autoWidth = !inlineWidth || inlineWidth === 'auto';
  const autoHeight = !inlineHeight || inlineHeight === 'auto';
  if (!autoWidth && !autoHeight) return;

  const { width: computedWidth, height: computedHeight } = window.getComputedStyle(canvas);
  const originalWidth = canvas.getAttribute('width');
  const originalHeight = canvas.getAttribute('height');
  const restoreBitmap = () => {
    if (originalWidth === null) canvas.removeAttribute('width');
    else canvas.setAttribute('width', originalWidth);
    if (originalHeight === null) canvas.removeAttribute('height');
    else canvas.setAttribute('height', originalHeight);
  };

  // Probe before the client observes or transfers the canvas. Leave stylesheet-sized axes responsive.
  // Doubling preserves the aspect ratio even for odd bitmap dimensions.
  canvas.width *= 2;
  canvas.height *= 2;
  const resized = window.getComputedStyle(canvas);
  const hiddenIntrinsic = computedWidth === 'auto' && computedHeight === 'auto';
  const pinWidth = autoWidth && (hiddenIntrinsic || resized.width !== computedWidth);
  const pinHeight = autoHeight && (hiddenIntrinsic || resized.height !== computedHeight);
  restoreBitmap();
  if (!pinWidth && !pinHeight) return;
  // Hidden canvases can report auto throughout the probe. Use the restored intrinsic size.
  const width = computedWidth === 'auto' ? `${canvas.width}px` : computedWidth;
  const height = computedHeight === 'auto' ? `${canvas.height}px` : computedHeight;
  if (pinWidth) style.width = width;
  if (pinHeight) style.height = height;

  return () => {
    // Restore intrinsic dimensions before removing the pins so restarts use the original layout.
    try {
      restoreBitmap();
    } finally {
      if (pinWidth && style.width === width) style.width = inlineWidth;
      if (pinHeight && style.height === height) style.height = inlineHeight;
    }
  };
}

function serializeLoaderOptions(options: Partial<NativeLoaderSurfaceUpdateOptions>): Record<string, string> {
  const payload: Record<string, string> = {};
  if (options.style !== undefined) payload.style = normalizeSurfaceStyle(options.style);
  if (options.accentColor !== undefined) payload.accentColor = options.accentColor;
  if (options.secondaryColor !== undefined) payload.secondaryColor = options.secondaryColor;
  if (options.text !== undefined) payload.text = options.text;
  if (options.textColor !== undefined) payload.textColor = options.textColor;
  if (options.backgroundColor !== undefined) payload.backgroundColor = options.backgroundColor;
  if (options.thickness !== undefined) payload.thickness = String(options.thickness);
  if (options.speed !== undefined) payload.speed = String(options.speed);
  if (options.progress !== undefined) {
    payload.progress =
      options.progress === null || !Number.isFinite(options.progress) || options.progress < 0
        ? ''
        : String(Math.min(1, Math.max(0, options.progress)));
  }
  return payload;
}

/**
 * High-level embedded native loader powered by `@capgo/capacitor-native-surface`.
 *
 * - **Mode A (`mode: 'canvas'`, default)**: streams 60fps native animated loaders (`producer: 'native-loader'`)
 *   directly into a DOM `<canvas>` with full stacked RGB+Alpha transparency (`alpha: true` by default).
 * - **Mode B (`mode: 'native-view'`)**: mounts a real native loader view (`viewType: 'native-loader-view'`)
 *   via `NativeViewController` (`same-layer`, `overlay`, or `underlay`).
 * - **Web**: automatically renders a crisp 60fps Canvas2D fallback matching native styles.
 */
export class NativeLoaderSurface {
  public readonly surfaceId: string;
  public readonly mode: NativeLoaderSurfaceMode;

  private readonly target: HTMLElement;
  private readonly options: NativeLoaderSurfaceOptions;
  private state: WebLoaderSurfaceState;

  private restoreCanvasSize?: () => void;
  private client: NativeSurfaceClient | null = null;
  private viewController: NativeViewController | null = null;
  private webRenderer: WebLoaderSurfaceRenderer | null = null;
  private ownedWebCanvas: HTMLCanvasElement | null = null;
  private operations = Promise.resolve();
  private generation = 0;
  private viewStarted = false;
  private pendingRemount?: Promise<void>;

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.operations.then(operation);
    this.operations = result.catch(() => undefined);
    return result;
  }

  constructor(target: HTMLCanvasElement | HTMLElement, options: NativeLoaderSurfaceOptions = {}) {
    this.target = target;
    this.options = options;
    this.mode = options.mode ?? 'canvas';
    this.surfaceId = options.surfaceId ?? `loader_surf_${Math.random().toString(36).slice(2, 10)}`;
    this.state = {
      style: normalizeSurfaceStyle(options.style),
      accentColor: options.accentColor ?? '#38bdf8',
      secondaryColor: options.secondaryColor ?? '#8b5cf6',
      text: options.text ?? '',
      textColor: options.textColor ?? 'rgba(255, 255, 255, 0.95)',
      backgroundColor: options.backgroundColor,
      thickness: options.thickness,
      speed: options.speed ?? 1,
      progress:
        options.progress === undefined || options.progress === null ? null : Math.min(1, Math.max(0, options.progress)),
      playing: true,
    };
  }

  /**
   * Current active loader style.
   */
  public get style(): NativeLoaderSurfaceStyle {
    return this.state.style;
  }

  /**
   * Starts streaming the native loader (Mode A), mounts the native view (Mode B),
   * or starts the Canvas2D preview on web.
   */
  public async start(): Promise<void> {
    const generation = this.generation;
    return this.enqueue(async () => {
      if (generation !== this.generation || this.webRenderer || this.viewController || this.client) return;
      await this.startBackend(generation);
    });
  }

  private async startBackend(generation: number): Promise<void> {
    try {
      await this.createBackend(generation);
    } catch (error) {
      await this.releaseBackend().catch(() => undefined);
      throw error;
    }
  }

  private async createBackend(generation: number): Promise<void> {
    const alpha = this.options.alpha ?? true;

    if (!Capacitor.isNativePlatform()) {
      const canvas = this.ensureWebCanvas();
      this.webRenderer = new WebLoaderSurfaceRenderer(canvas, {
        state: this.state,
        alpha,
        onTelemetry: this.options.onTelemetry,
      });
      this.webRenderer.start(this.options.autoResize !== false);
      return;
    }

    const { NativeSurfaceClient: SurfaceClientCtor, NativeViewController: ViewControllerCtor } =
      await import('@capgo/capacitor-native-surface');

    if (generation !== this.generation) return;
    const nativeOptions = { ...this.options.options, ...serializeLoaderOptions(this.state) };

    if (this.mode === 'native-view') {
      this.viewController = new ViewControllerCtor(this.target, {
        surfaceId: this.surfaceId,
        viewType: 'native-loader-view',
        placement: this.options.placement ?? 'same-layer',
        scrollContainer: this.options.scrollContainer,
        options: nativeOptions,
      });
      await this.viewController.mount();
      if (generation === this.generation) this.viewStarted = true;
      return;
    }

    if (!(this.target instanceof HTMLCanvasElement)) {
      throw new Error('NativeLoaderSurface in "canvas" mode requires an HTMLCanvasElement target.');
    }

    this.restoreCanvasSize = pinIntrinsicCanvasSize(this.target);
    this.client = new SurfaceClientCtor(this.target, {
      ...this.options,
      surfaceId: this.surfaceId,
      producer: 'native-loader',
      fps: this.options.fps ?? 60,
      alpha,
      useWorker: this.options.useWorker ?? false,
      forwardInput: this.options.forwardInput ?? false,
      options: nativeOptions,
    });
    await this.client.start();
  }

  /**
   * Stops the native surface stream or unmounts the native view and frees resources.
   */
  public async stop(): Promise<void> {
    this.generation++;
    this.viewStarted = false;
    this.pendingRemount = undefined;
    return this.enqueue(() => this.releaseBackend());
  }

  private async releaseBackend(): Promise<void> {
    if (this.webRenderer) {
      this.webRenderer.stop();
      this.webRenderer = null;
    }

    if (this.ownedWebCanvas) {
      this.ownedWebCanvas.remove();
      this.ownedWebCanvas = null;
    }

    if (this.viewController) {
      const backend = this.viewController;
      this.viewController = null;
      await backend.unmount();
    }

    const client = this.client;
    this.client = null;
    const restore = this.restoreCanvasSize;
    this.restoreCanvasSize = undefined;
    try {
      await client?.stop();
    } finally {
      restore?.();
    }
  }

  /**
   * Switches the animated loader style live (`spinner`, `ring`, `pulse`, `dots`, `bars`, etc.)
   * and optionally updates accent color, text, speed, or thickness in the same command.
   */
  public async setStyle(style: NativeLoaderSurfaceStyle, options: NativeLoaderSurfaceStyleOptions = {}): Promise<void> {
    return this.update({ ...options, style: normalizeSurfaceStyle(style) });
  }

  /**
   * Sets determinate progress (`0` to `1`), or `null` to return to indeterminate animation.
   */
  public async setProgress(progress: number | null): Promise<void> {
    return this.update({ progress });
  }

  /**
   * Updates the optional caption text shown below the loader.
   */
  public async setText(text: string): Promise<void> {
    return this.update({ text });
  }

  /**
   * Updates the loader accent (and optional secondary gradient) color.
   */
  public async setAccentColor(accentColor: string, secondaryColor?: string): Promise<void> {
    return this.update({ accentColor, secondaryColor });
  }

  /**
   * Updates the animation speed multiplier (`0.1` to `8`).
   */
  public async setSpeed(speed: number): Promise<void> {
    return this.update({ speed });
  }

  /**
   * Applies multiple style, color, text, speed, or progress updates in one command.
   */
  public async update(input: NativeLoaderSurfaceUpdateOptions): Promise<void> {
    const options = { ...input };
    if (Number.isNaN(options.speed)) delete options.speed;
    this.applyLocalState(options);
    const generation = this.generation;
    if (this.mode === 'native-view' && Capacitor.isNativePlatform()) {
      // The controller reads options only at mount. Share one queued remount per burst.
      this.pendingRemount ??= this.enqueue(async () => {
        if (generation !== this.generation) return;
        this.pendingRemount = undefined;
        if (!this.viewStarted) return;
        await this.releaseBackend();
        if (generation === this.generation) await this.startBackend(generation);
      });
      return this.pendingRemount;
    }

    return this.enqueue(async () => {
      if (generation !== this.generation) return;
      if (this.webRenderer) {
        this.webRenderer.applyUpdate(options);
      } else if (this.client) {
        await this.client.sendCommand('update', serializeLoaderOptions(options));
      }
    });
  }

  /**
   * Sends a raw producer command to the underlying Mode A `native-loader` surface.
   */
  public async sendCommand(command: string, payload?: Record<string, string>): Promise<SendSurfaceCommandResult> {
    if (!this.client) {
      return { result: {} };
    }
    return this.client.sendCommand(command, payload);
  }

  private applyLocalState(options: NativeLoaderSurfaceUpdateOptions): void {
    if (options.style !== undefined) this.state.style = normalizeSurfaceStyle(options.style);
    if (options.accentColor !== undefined) this.state.accentColor = options.accentColor;
    if (options.secondaryColor !== undefined) this.state.secondaryColor = options.secondaryColor;
    if (options.text !== undefined) this.state.text = options.text;
    if (options.textColor !== undefined) this.state.textColor = options.textColor;
    if (options.backgroundColor !== undefined) this.state.backgroundColor = options.backgroundColor;
    if (options.thickness !== undefined) this.state.thickness = options.thickness;
    if (options.speed !== undefined) {
      this.state.speed = Math.min(8, Math.max(0.1, options.speed));
    }
    if (options.progress !== undefined) {
      this.state.progress =
        options.progress === null || !Number.isFinite(options.progress) || options.progress < 0
          ? null
          : Math.min(1, Math.max(0, options.progress));
    }
  }

  private ensureWebCanvas(): HTMLCanvasElement {
    if (this.target instanceof HTMLCanvasElement) {
      return this.target;
    }
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-native-loader-surface', '1');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    this.target.appendChild(canvas);
    this.ownedWebCanvas = canvas;
    return canvas;
  }
}
