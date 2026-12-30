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

  private client: NativeSurfaceClient | null = null;
  private viewController: NativeViewController | null = null;
  private webRenderer: WebLoaderSurfaceRenderer | null = null;
  private ownedWebCanvas: HTMLCanvasElement | null = null;
  private started = false;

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
    if (this.started) return;
    this.started = true;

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

    const nativeOptions: Record<string, string> = {
      ...this.options.options,
      ...serializeLoaderOptions({
        style: this.state.style,
        accentColor: this.state.accentColor,
        secondaryColor: this.state.secondaryColor,
        text: this.state.text,
        textColor: this.state.textColor,
        backgroundColor: this.state.backgroundColor,
        thickness: this.state.thickness,
        speed: this.state.speed,
        progress: this.state.progress,
      }),
    };

    const { NativeSurfaceClient: SurfaceClientCtor, NativeViewController: ViewControllerCtor } =
      await import('@capgo/capacitor-native-surface');

    if (this.mode === 'native-view') {
      this.viewController = new ViewControllerCtor(this.target, {
        surfaceId: this.surfaceId,
        viewType: 'native-loader-view',
        placement: this.options.placement ?? 'same-layer',
        scrollContainer: this.options.scrollContainer,
        options: nativeOptions,
      });
      await this.viewController.mount();
      return;
    }

    if (!(this.target instanceof HTMLCanvasElement)) {
      throw new Error('NativeLoaderSurface in "canvas" mode requires an HTMLCanvasElement target.');
    }

    this.client = new SurfaceClientCtor(this.target, {
      ...this.options,
      surfaceId: this.surfaceId,
      producer: 'native-loader',
      fps: this.options.fps ?? 60,
      alpha,
      forwardInput: this.options.forwardInput ?? false,
      options: nativeOptions,
    });
    await this.client.start();
  }

  /**
   * Stops the native surface stream or unmounts the native view and frees resources.
   */
  public async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;

    if (this.webRenderer) {
      this.webRenderer.stop();
      this.webRenderer = null;
    }

    if (this.ownedWebCanvas) {
      this.ownedWebCanvas.remove();
      this.ownedWebCanvas = null;
    }

    if (this.viewController) {
      await this.viewController.unmount();
      this.viewController = null;
    }

    if (this.client) {
      await this.client.stop();
      this.client = null;
    }
  }

  /**
   * Switches the animated loader style live (`spinner`, `ring`, `pulse`, `dots`, `bars`, etc.)
   * and optionally updates accent color, text, speed, or thickness in the same command.
   */
  public async setStyle(style: NativeLoaderSurfaceStyle, options: NativeLoaderSurfaceStyleOptions = {}): Promise<void> {
    const normalized = normalizeSurfaceStyle(style);
    const merged: NativeLoaderSurfaceUpdateOptions = { ...options, style: normalized };
    this.applyLocalState(merged);

    if (this.webRenderer) {
      this.webRenderer.applyUpdate(merged);
      return;
    }
    if (this.client) {
      await this.client.sendCommand('setStyle', serializeLoaderOptions(merged));
    }
  }

  /**
   * Sets determinate progress (`0` to `1`), or `null` to return to indeterminate animation.
   */
  public async setProgress(progress: number | null): Promise<void> {
    const normalized =
      progress === null || !Number.isFinite(progress) || progress < 0 ? null : Math.min(1, Math.max(0, progress));
    this.state.progress = normalized;

    if (this.webRenderer) {
      this.webRenderer.applyUpdate({ progress: normalized });
      return;
    }
    if (this.client) {
      await this.client.sendCommand('setProgress', {
        progress: normalized === null ? '' : String(normalized),
      });
    }
  }

  /**
   * Updates the optional caption text shown below the loader.
   */
  public async setText(text: string): Promise<void> {
    this.state.text = text;
    if (this.webRenderer) {
      this.webRenderer.applyUpdate({ text });
      return;
    }
    if (this.client) {
      await this.client.sendCommand('setText', { text });
    }
  }

  /**
   * Updates the loader accent (and optional secondary gradient) color.
   */
  public async setAccentColor(accentColor: string, secondaryColor?: string): Promise<void> {
    this.state.accentColor = accentColor;
    if (secondaryColor !== undefined) {
      this.state.secondaryColor = secondaryColor;
    }
    if (this.webRenderer) {
      this.webRenderer.applyUpdate({ accentColor, secondaryColor });
      return;
    }
    if (this.client) {
      const payload: Record<string, string> = { accentColor };
      if (secondaryColor !== undefined) payload.secondaryColor = secondaryColor;
      await this.client.sendCommand('setAccentColor', payload);
    }
  }

  /**
   * Updates the animation speed multiplier (`0.1` to `8`).
   */
  public async setSpeed(speed: number): Promise<void> {
    const clamped = Math.min(8, Math.max(0.1, Number.isFinite(speed) ? speed : 1));
    this.state.speed = clamped;
    if (this.webRenderer) {
      this.webRenderer.applyUpdate({ speed: clamped });
      return;
    }
    if (this.client) {
      await this.client.sendCommand('setSpeed', { speed: String(clamped) });
    }
  }

  /**
   * Applies multiple style, color, text, speed, or progress updates in one command.
   */
  public async update(options: NativeLoaderSurfaceUpdateOptions): Promise<void> {
    this.applyLocalState(options);
    if (this.webRenderer) {
      this.webRenderer.applyUpdate(options);
      return;
    }
    if (this.client) {
      await this.client.sendCommand('update', serializeLoaderOptions(options));
    }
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
      this.state.speed = Math.min(8, Math.max(0.1, Number.isFinite(options.speed) ? options.speed : 1));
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
