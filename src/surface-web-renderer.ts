import type { SurfaceTelemetry } from '@capgo/capacitor-native-surface';

import type { NativeLoaderSurfaceStyle, NativeLoaderSurfaceUpdateOptions } from './definitions.js';
import { observeCanvasSize, pinIntrinsicCanvasSize } from './surface-sizing.js';

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface WebLoaderSurfaceState {
  style: NativeLoaderSurfaceStyle;
  accentColor: string;
  secondaryColor: string;
  text: string;
  textColor: string;
  backgroundColor?: string;
  thickness?: number;
  speed: number;
  progress: number | null;
  playing: boolean;
}

export interface WebLoaderRendererOptions {
  state: WebLoaderSurfaceState;
  alpha: boolean;
  onTelemetry?: (stats: SurfaceTelemetry) => void;
}

const VALID_STYLES = new Set<NativeLoaderSurfaceStyle>([
  'spinner',
  'ring',
  'pulse',
  'dots',
  'bars',
  'orbit',
  'wave',
  'halo',
  'siri',
]);

const DEFAULT_ACCENT: RgbaColor = { r: 56, g: 189, b: 248, a: 1 };
const DEFAULT_SECONDARY: RgbaColor = { r: 139, g: 92, b: 246, a: 1 };
const DEFAULT_TEXT: RgbaColor = { r: 255, g: 255, b: 255, a: 0.95 };

export function normalizeSurfaceStyle(raw?: string): NativeLoaderSurfaceStyle {
  const normalized = (raw ?? 'spinner').trim().toLowerCase() as NativeLoaderSurfaceStyle;
  return VALID_STYLES.has(normalized) ? normalized : 'spinner';
}

function parseColor(raw: string | undefined, fallback: RgbaColor): RgbaColor {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    let expanded: string;
    if (hex.length === 3) {
      expanded = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}ff`;
    } else if (hex.length === 4) {
      expanded = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
    } else if (hex.length === 6) {
      expanded = `${hex}ff`;
    } else if (hex.length === 8) {
      expanded = hex;
    } else {
      return fallback;
    }
    const parsed = Number.parseInt(expanded, 16);
    if (!Number.isFinite(parsed)) return fallback;
    return {
      r: (parsed >>> 24) & 0xff,
      g: (parsed >>> 16) & 0xff,
      b: (parsed >>> 8) & 0xff,
      a: (parsed & 0xff) / 255,
    };
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('rgba(') || lower.startsWith('rgb(')) {
    const inner = lower.slice(lower.indexOf('(') + 1, lower.lastIndexOf(')'));
    const parts = inner.split(',').map((part) => Number.parseFloat(part.trim()));
    if (parts.length === 3 && parts.every(Number.isFinite)) {
      return {
        r: Math.max(0, Math.min(255, parts[0])),
        g: Math.max(0, Math.min(255, parts[1])),
        b: Math.max(0, Math.min(255, parts[2])),
        a: 1,
      };
    }
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      return {
        r: Math.max(0, Math.min(255, parts[0])),
        g: Math.max(0, Math.min(255, parts[1])),
        b: Math.max(0, Math.min(255, parts[2])),
        a: Math.max(0, Math.min(1, parts[3])),
      };
    }
  }
  return fallback;
}

function rgbaString(color: RgbaColor, alphaMultiplier = 1): string {
  const a = Math.max(0, Math.min(1, color.a * alphaMultiplier));
  return `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${a.toFixed(3)})`;
}

function mixColor(first: RgbaColor, second: RgbaColor, fraction: number): RgbaColor {
  const t = Math.max(0, Math.min(1, fraction));
  return {
    r: first.r + (second.r - first.r) * t,
    g: first.g + (second.g - first.g) * t,
    b: first.b + (second.b - first.b) * t,
    a: first.a + (second.a - first.a) * t,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width * 0.5, height * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/**
 * Crisp Canvas2D fallback renderer for `NativeLoaderSurface` on web browsers.
 */
export class WebLoaderSurfaceRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly alpha: boolean;
  private readonly onTelemetry?: (stats: SurfaceTelemetry) => void;
  private state: WebLoaderSurfaceState;

  private sizePin?: ReturnType<typeof pinIntrinsicCanvasSize>;
  private intrinsicBitmap?: { width: number; height: number };
  private rafId: number | null = null;
  private disconnectResize?: () => void;
  private running = false;
  private elapsedTime = 0;
  private lastFrameMs = 0;
  private frameSeq = 0;
  private statsFrames = 0;
  private lastStatsMs = 0;

  constructor(canvas: HTMLCanvasElement, options: WebLoaderRendererOptions) {
    this.canvas = canvas;
    this.alpha = options.alpha;
    this.onTelemetry = options.onTelemetry;
    this.state = { ...options.state };
    this.applyUpdate(options.state);
  }

  public start(autoResize = true): void {
    if (this.running) return;
    this.running = true;
    this.syncCanvasSize();
    this.lastFrameMs = performance.now();
    this.lastStatsMs = this.lastFrameMs;

    if (autoResize) {
      this.disconnectResize = observeCanvasSize(this.canvas, () => this.syncCanvasSize(), !!this.sizePin?.update);
    }

    const tick = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.1, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      if (this.state.playing) {
        this.elapsedTime += dt * this.state.speed;
      }
      this.renderFrame();
      this.recordTelemetry(now);
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.disconnectResize?.();
    this.disconnectResize = undefined;
    this.sizePin?.restore();
    this.sizePin = undefined;
    this.intrinsicBitmap = undefined;
  }

  public syncCanvasSize(): void {
    // An unpinned auto axis uses the bitmap ratio. Never measure from the last rounded frame.
    if (this.intrinsicBitmap) {
      const { width, height } = this.intrinsicBitmap;
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
    }
    if (this.sizePin) this.sizePin.update?.();
    else this.sizePin = pinIntrinsicCanvasSize(this.canvas);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Computed dimensions exclude transforms and use the same box as inline CSS.
    const layout = window.getComputedStyle(this.canvas);
    const { width, height } = layout;
    let cssWidth = parseFloat(width);
    let cssHeight = parseFloat(height);
    if (layout.boxSizing === 'border-box') {
      if (this.sizePin && !this.intrinsicBitmap && (!layout.aspectRatio || layout.aspectRatio.startsWith('auto'))) {
        const { width, height, style } = this.canvas;
        const autoAxis = !style.width || style.width === 'auto' || !style.height || style.height === 'auto';
        if (autoAxis && width > 0 && height > 0) this.intrinsicBitmap = { width, height };
      }
      cssWidth -=
        parseFloat(layout.paddingLeft) +
        parseFloat(layout.paddingRight) +
        parseFloat(layout.borderLeftWidth) +
        parseFloat(layout.borderRightWidth);
      cssHeight -=
        parseFloat(layout.paddingTop) +
        parseFloat(layout.paddingBottom) +
        parseFloat(layout.borderTopWidth) +
        parseFloat(layout.borderBottomWidth);
    }
    if (!(cssWidth > 0 && cssHeight > 0)) return;
    // Scale before rounding, limiting extra allocation for extremely thin surfaces.
    const minScale = 64 / Math.min(cssWidth, cssHeight);
    const scale = Math.max(dpr, Math.min(minScale, 8192 / Math.max(cssWidth, cssHeight)));
    const nextWidth = Math.max(64, Math.round((cssWidth * scale) / 2) * 2);
    const nextHeight = Math.max(64, Math.round((cssHeight * scale) / 2) * 2);
    if (this.canvas.width !== nextWidth || this.canvas.height !== nextHeight) {
      this.canvas.width = nextWidth;
      this.canvas.height = nextHeight;
    }
  }

  public applyUpdate(update: Partial<NativeLoaderSurfaceUpdateOptions> & { playing?: boolean }): void {
    if (update.style !== undefined) this.state.style = normalizeSurfaceStyle(update.style);
    if (update.accentColor !== undefined) this.state.accentColor = update.accentColor;
    if (update.secondaryColor !== undefined) this.state.secondaryColor = update.secondaryColor;
    if (update.text !== undefined) this.state.text = update.text;
    if (update.textColor !== undefined) this.state.textColor = update.textColor;
    if (update.backgroundColor !== undefined) {
      const trimmed = update.backgroundColor.trim().toLowerCase();
      this.state.backgroundColor =
        !trimmed || trimmed === 'transparent' || trimmed === 'none' ? undefined : update.backgroundColor;
    }
    if (update.thickness !== undefined) this.state.thickness = update.thickness;
    if (update.speed !== undefined) {
      this.state.speed = Math.min(8, Math.max(0.1, Number.isNaN(update.speed) ? 1 : update.speed));
    }
    if (update.progress !== undefined) {
      this.state.progress =
        update.progress === null || !Number.isFinite(update.progress) || update.progress < 0
          ? null
          : Math.min(1, Math.max(0, update.progress));
    }
    if (update.playing !== undefined) this.state.playing = update.playing;
    if (this.running) {
      this.renderFrame();
    }
  }

  public renderFrame(): void {
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const width = this.canvas.width;
    const height = this.canvas.height;
    ctx.clearRect(0, 0, width, height);

    if (!this.alpha && !this.state.backgroundColor) {
      ctx.fillStyle = '#0c101c';
      ctx.fillRect(0, 0, width, height);
    }

    if (this.state.backgroundColor) {
      const bg = parseColor(this.state.backgroundColor, { r: 10, g: 12, b: 18, a: 0.72 });
      drawRoundedRect(ctx, 0, 0, width, height, Math.min(width, height) * 0.18);
      ctx.fillStyle = rgbaString(bg);
      ctx.fill();
    }

    const accent = parseColor(this.state.accentColor, DEFAULT_ACCENT);
    const secondary = parseColor(this.state.secondaryColor, DEFAULT_SECONDARY);
    const textColor = parseColor(this.state.textColor, DEFAULT_TEXT);

    const hasText = this.state.text.length > 0;
    const textReserve = hasText ? Math.max(22, Math.min(height * 0.28, 44)) : 0;
    const graphicHeight = Math.max(16, height - textReserve);
    const size = Math.min(width, graphicHeight) * (hasText ? 0.78 : 0.82);
    const cx = width * 0.5;
    const cy = hasText ? graphicHeight * 0.5 + height * 0.03 : height * 0.5;
    const strokeWidth =
      this.state.thickness && this.state.thickness > 0
        ? Math.min(size * 0.22, Math.max(1.5, this.state.thickness))
        : Math.max(2.5, size * 0.085);

    const time = this.elapsedTime;
    ctx.save();
    switch (this.state.style) {
      case 'spinner':
        this.drawSpinner(ctx, cx, cy, size, time, accent, secondary);
        break;
      case 'ring':
        this.drawRing(ctx, cx, cy, size, strokeWidth, time, accent, secondary);
        break;
      case 'pulse':
        this.drawPulse(ctx, cx, cy, size, strokeWidth, time, accent, secondary);
        break;
      case 'dots':
        this.drawDots(ctx, cx, cy, size, time, accent, secondary);
        break;
      case 'bars':
        this.drawBars(ctx, cx, cy, size, time, accent, secondary);
        break;
      case 'orbit':
        this.drawOrbit(ctx, cx, cy, size, strokeWidth, time, accent, secondary);
        break;
      case 'wave':
        this.drawWave(ctx, cx, cy, size, strokeWidth, time, accent, secondary);
        break;
      case 'halo':
        this.drawHalo(ctx, cx, cy, size, strokeWidth, time, accent, secondary);
        break;
      case 'siri':
        this.drawSiri(ctx, cx, cy, size, time, accent, secondary);
        break;
    }

    if (this.state.progress !== null && ['dots', 'orbit', 'wave', 'halo', 'siri'].includes(this.state.style)) {
      this.drawRing(ctx, cx, cy, size * 1.16, strokeWidth * 0.5, time, accent, secondary);
    }

    if (hasText) {
      const fontSize = Math.max(11, Math.min(textReserve * 0.55, width * 0.095));
      ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillStyle = rgbaString(textColor);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const textY = Math.min(height - fontSize * 0.7, cy + size * 0.5 + textReserve * 0.45);
      ctx.fillText(this.state.text, cx, textY);
    }
    ctx.restore();
  }

  private drawSpinner(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const spokeCount = 12;
    const innerR = size * 0.22;
    const outerR = size * 0.44;
    const active = ((time * 1.15) % 1) * spokeCount;

    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2.2, size * 0.068);

    for (let index = 0; index < spokeCount; index += 1) {
      const angle = (index / spokeCount) * Math.PI * 2 - Math.PI * 0.5;
      let intensity: number;
      if (this.state.progress !== null) {
        intensity = index < this.state.progress * spokeCount ? 1 : 0.18;
      } else {
        let dist = active - index;
        if (dist < 0) dist += spokeCount;
        const norm = 1 - dist / spokeCount;
        intensity = 0.16 + 0.84 * Math.pow(norm, 2.1);
      }
      const color = mixColor(accent, secondary, (index / spokeCount) * 0.45);
      ctx.strokeStyle = rgbaString(color, intensity);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
      ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
      ctx.stroke();
    }
  }

  private drawRing(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    strokeWidth: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const radius = Math.max(4, (size - strokeWidth) * 0.44);
    ctx.lineCap = 'round';
    ctx.lineWidth = strokeWidth;

    ctx.strokeStyle = rgbaString(accent, 0.18);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    const sweepRatio = this.state.progress ?? 0.28 + 0.44 * (0.5 + 0.5 * Math.sin(time * 2.2));
    if (sweepRatio === 0) return;
    const startAngle = this.state.progress === null ? time * 3.4 - Math.PI * 0.5 : -Math.PI * 0.5;
    const totalSweep = Math.max(0.02, sweepRatio) * Math.PI * 2;
    const segments = 24;

    for (let step = 0; step < segments; step += 1) {
      const f0 = step / segments;
      const f1 = (step + 1) / segments;
      ctx.strokeStyle = rgbaString(mixColor(accent, secondary, f1));
      ctx.beginPath();
      ctx.arc(cx, cy, radius, startAngle + totalSweep * f0, startAngle + totalSweep * f1);
      ctx.stroke();
    }
  }

  private drawPulse(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    strokeWidth: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const ringCount = 3;
    const maxR = size * 0.46;
    ctx.lineWidth = Math.max(2, strokeWidth * 0.72);

    for (let index = 0; index < ringCount; index += 1) {
      const rawPhase = time * 0.78 + index / ringCount;
      const phase = this.state.progress ?? ((rawPhase % 1) + 1) % 1;
      const eased = 1 - Math.pow(1 - phase, 2.2);
      const radius = Math.max(3, maxR * (0.16 + eased * 0.84));
      const color = mixColor(accent, secondary, index / ringCount);
      ctx.strokeStyle = rgbaString(color, (1 - phase) * 0.92);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    const coreScale = 0.88 + 0.14 * Math.sin(time * 4.5);
    ctx.fillStyle = rgbaString(accent);
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.11 * coreScale, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawDots(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const count = 3;
    const baseRadius = size * 0.11;
    const spacing = size * 0.3;
    const startX = cx - spacing;

    for (let index = 0; index < count; index += 1) {
      const wave = Math.sin(time * 5.2 - index * 0.85);
      const bounce = wave * size * 0.14;
      const scale = 0.78 + 0.28 * ((wave + 1) * 0.5);
      const alpha = 0.45 + 0.55 * ((wave + 1) * 0.5);
      ctx.fillStyle = rgbaString(mixColor(accent, secondary, index / Math.max(1, count - 1)), alpha);
      ctx.beginPath();
      ctx.arc(startX + index * spacing, cy - bounce, baseRadius * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawBars(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const count = 5;
    const barWidth = Math.max(3, size * 0.11);
    const gap = size * 0.065;
    const totalWidth = barWidth * count + gap * (count - 1);
    const startX = cx - totalWidth * 0.5;

    for (let index = 0; index < count; index += 1) {
      let ratio: number;
      if (this.state.progress !== null) {
        const threshold = (index + 1) / count;
        ratio = this.state.progress >= threshold ? 0.92 : this.state.progress > index / count ? 0.62 : 0.26;
      } else {
        ratio = 0.28 + 0.72 * ((Math.sin(time * 5.4 + index * 0.72) + 1) * 0.5);
      }
      const barHeight = Math.max(barWidth, size * 0.7 * ratio);
      const x = startX + index * (barWidth + gap);
      const y = cy - barHeight * 0.5;
      drawRoundedRect(ctx, x, y, barWidth, barHeight, barWidth * 0.5);
      ctx.fillStyle = rgbaString(mixColor(accent, secondary, index / Math.max(1, count - 1)));
      ctx.fill();
    }
  }

  private drawOrbit(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    strokeWidth: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const orbitR = size * 0.36;
    ctx.lineWidth = Math.max(1.5, strokeWidth * 0.5);
    ctx.strokeStyle = rgbaString(accent, 0.18);
    ctx.beginPath();
    ctx.arc(cx, cy, orbitR, 0, Math.PI * 2);
    ctx.stroke();

    const dotCount = 6;
    const dotR = size * 0.068;
    for (let index = 0; index < dotCount; index += 1) {
      const angle = time * 2.8 + index * ((Math.PI * 2) / dotCount);
      const alpha = 0.35 + 0.65 * ((index + 1) / dotCount);
      ctx.fillStyle = rgbaString(mixColor(accent, secondary, index / dotCount), alpha);
      ctx.beginPath();
      ctx.arc(cx + Math.cos(angle) * orbitR, cy + Math.sin(angle) * orbitR, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawWave(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    strokeWidth: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const waveWidth = size * 0.86;
    const startX = cx - waveWidth * 0.5;
    const amp = size * 0.18;
    const steps = 28;
    ctx.lineWidth = Math.max(2.5, strokeWidth * 0.8);
    ctx.lineCap = 'round';

    for (let step = 0; step < steps; step += 1) {
      const f0 = step / steps;
      const f1 = (step + 1) / steps;
      ctx.strokeStyle = rgbaString(mixColor(accent, secondary, f1));
      ctx.beginPath();
      ctx.moveTo(startX + waveWidth * f0, cy + Math.sin(f0 * Math.PI * 2 + time * 4.2) * amp);
      ctx.lineTo(startX + waveWidth * f1, cy + Math.sin(f1 * Math.PI * 2 + time * 4.2) * amp);
      ctx.stroke();
    }
  }

  private drawHalo(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    strokeWidth: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const radius = size * 0.36;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(strokeWidth * 1.45, size * 0.13);
    const segments = 32;
    const baseAngle = time * 2.4;

    for (let step = 0; step < segments; step += 1) {
      const f0 = step / segments;
      const f1 = (step + 1) / segments;
      const blend = 0.5 + 0.5 * Math.sin(f0 * Math.PI * 2);
      ctx.strokeStyle = rgbaString(mixColor(accent, secondary, blend), 0.82);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, baseAngle + f0 * Math.PI * 2, baseAngle + f1 * Math.PI * 2 + 0.04);
      ctx.stroke();
    }
  }

  private drawSiri(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    time: number,
    accent: RgbaColor,
    secondary: RgbaColor,
  ): void {
    const orbRadius = size * 0.25;
    const orbitOffset = size * 0.13;
    for (let index = 0; index < 4; index += 1) {
      const angle = time * 2.1 + index * Math.PI * 0.5;
      const scale = 0.76 + 0.22 * Math.sin(angle + index);
      const r = orbRadius * scale * 1.35;
      const x = cx + Math.cos(angle) * orbitOffset;
      const y = cy + Math.sin(angle * 1.15) * orbitOffset;
      const color = mixColor(accent, secondary, index / 3);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, rgbaString(color, 0.92));
      grad.addColorStop(0.55, rgbaString(color, 0.32));
      grad.addColorStop(1, rgbaString(color, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private recordTelemetry(now: number): void {
    this.frameSeq += 1;
    this.statsFrames += 1;
    const dt = now - this.lastStatsMs;
    if (dt >= 500) {
      const fps = Math.round((this.statsFrames / (dt / 1000)) * 10) / 10;
      this.onTelemetry?.({
        fps,
        nativeEncodeMs: 0,
        webDecodeMs: 0,
        bitrateMbps: 0,
        frameSeq: this.frameSeq,
        droppedFrames: 0,
        width: this.canvas.width,
        height: this.canvas.height,
        stackedAlpha: this.alpha,
        rendererMode: 'web-fallback',
        codec: 'web-canvas2d',
      });
      this.statsFrames = 0;
      this.lastStatsMs = now;
    }
  }
}
