import { WebPlugin } from '@capacitor/core';

import type {
  NativeLoaderConfigureOptions,
  NativeLoaderHideOptions,
  NativeLoaderPlugin,
  NativeLoaderProgressOptions,
  NativeLoaderShowOptions,
  NativeLoaderShowResult,
  NativeLoaderStateResult,
  NativeLoaderUpdateOptions,
  NativeLoaderWebViewLayout,
  PluginVersionResult,
} from './definitions.js';

interface LoaderRecord {
  /** Rendered element. Undefined while the loader waits for `showDelay`. */
  element?: HTMLElement;
  options: RequiredOptions;
  /** `autoHide` timer. */
  timer?: ReturnType<typeof setTimeout>;
  /** `showDelay` timer. */
  delayTimer?: ReturnType<typeof setTimeout>;
  /** Deferred hide waiting for `minVisibleDuration`. */
  hideTimer?: ReturnType<typeof setTimeout>;
  /** Exit transition timer. */
  leaveTimer?: ReturnType<typeof setTimeout>;
  /** `performance.now()` when the loader became visible. */
  shownAt?: number;
  /** Presentation order, used by `getState` and implicit `hide`/`setProgress` targets. */
  presentedSeq?: number;
}

type RequiredOptions = NativeLoaderShowOptions & {
  id: string;
  style: NonNullable<NativeLoaderShowOptions['style']>;
  placement: NonNullable<NativeLoaderShowOptions['placement']>;
  size: number;
  thickness: number;
  speed: number;
  colors: string[];
  interactionMode: NonNullable<NativeLoaderShowOptions['interactionMode']>;
  reducedMotion: NonNullable<NativeLoaderShowOptions['reducedMotion']>;
};

const DEFAULT_COLORS = ['#71f6ff', '#8b5cf6', '#ff4ecd', '#fff7ad'];
/** Exit is shorter than the 220ms entrance so dismissal feels responsive. */
const EXIT_DURATION_MS = 160;
/** `showDelay` / `minVisibleDuration` are clamped to 0..600000 ms (10 minutes). */
const MAX_TIMING_MS = 600_000;

const clampTiming = (value: number | undefined): number => Math.min(MAX_TIMING_MS, Math.max(0, Number(value) || 0));

interface SavedBackgroundState {
  inert: boolean;
  ariaBusy: string | null;
}

export class NativeLoaderWeb extends WebPlugin implements NativeLoaderPlugin {
  private root?: HTMLElement;
  private liveRegion?: HTMLElement;
  private styleElement?: HTMLStyleElement;
  private defaults: NativeLoaderShowOptions = {};
  private records = new Map<string, LoaderRecord>();
  private savedBodyStyle?: Partial<CSSStyleDeclaration>;
  private blockedBackground = new Map<Element, SavedBackgroundState>();
  private backgroundObserver?: MutationObserver;
  private announceTimer?: ReturnType<typeof setTimeout>;
  private presentedCounter = 0;

  async configure(options: NativeLoaderConfigureOptions): Promise<void> {
    this.defaults = {
      ...this.defaults,
      ...(options.defaults ?? {}),
    };
  }

  async show(options: NativeLoaderShowOptions = {}): Promise<NativeLoaderShowResult> {
    const raw = { ...this.defaults, ...options };
    const merged = this.normalizeOptions(raw);

    const existing = this.records.get(merged.id);
    if (existing && !existing.element) {
      // Still waiting for `showDelay`: keep the timer and merge only the fields
      // supplied now, so normalization defaults do not override earlier ones.
      existing.options = this.normalizeOptions({ ...existing.options, ...raw, id: merged.id });
      return { id: merged.id };
    }
    if (existing) {
      // Showing again retargets a loader that is waiting to hide or fading out
      // instead of letting the pending removal swallow the new request.
      this.cancelPendingHide(existing);
      await this.update({ ...merged, id: merged.id });
      return { id: merged.id };
    }

    const record: LoaderRecord = { options: merged };
    this.records.set(merged.id, record);

    const delay = merged.showDelay ?? 0;
    if (delay > 0) {
      record.delayTimer = setTimeout(() => {
        record.delayTimer = undefined;
        if (this.records.get(merged.id) === record) {
          this.reveal(record);
        }
      }, delay);
      return { id: merged.id };
    }

    this.reveal(record);
    return { id: merged.id };
  }

  async update(options: NativeLoaderUpdateOptions): Promise<void> {
    const existing = this.records.get(options.id);
    if (!existing) {
      await this.show(options);
      return;
    }

    const merged = this.normalizeOptions({
      ...existing.options,
      ...options,
      id: options.id,
    });
    existing.options = merged;

    // Still waiting for `showDelay`: the new options are used when it appears.
    if (!existing.element) return;

    if (existing.timer) {
      clearTimeout(existing.timer);
      existing.timer = undefined;
    }

    const next = this.render(merged);
    if (existing.leaveTimer) {
      next.classList.add('native-loader--leaving');
    }
    existing.element.replaceWith(next);
    existing.element = next;
    this.scheduleAutoHide(existing);
    this.applyInteractionMode();
  }

  async setProgress(options: NativeLoaderProgressOptions): Promise<void> {
    const id = options.id ?? this.currentId();
    if (!id) return;

    const record = this.records.get(id);
    if (!record) return;

    const progress = Math.max(0, Math.min(1, options.progress));
    const graphic = record.element?.querySelector<HTMLElement>('.native-loader--determinate');
    if (graphic && record.options.progress !== undefined) {
      // Patch the existing determinate loader in place so the bar can
      // transition smoothly instead of being re-rendered on every tick.
      record.options = { ...record.options, progress };
      this.applyProgress(graphic, record.element?.querySelector('[role="progressbar"]') ?? undefined, progress);
      return;
    }

    await this.update({
      ...record.options,
      id,
      progress,
    });
  }

  async hide(options: NativeLoaderHideOptions = {}): Promise<void> {
    const id = options.id ?? this.currentId();
    if (!id) return;

    const record = this.records.get(id);
    if (!record) return;

    if (record.timer) {
      clearTimeout(record.timer);
      record.timer = undefined;
    }

    // Never became visible: drop it without any flash.
    if (!record.element) {
      if (record.delayTimer) clearTimeout(record.delayTimer);
      this.records.delete(id);
      this.restoreLayoutIfIdle(options);
      return;
    }

    if (record.leaveTimer || record.hideTimer) return;

    const minVisible = record.options.minVisibleDuration ?? 0;
    const elapsed = performance.now() - (record.shownAt ?? 0);
    if (minVisible > 0 && elapsed < minVisible) {
      record.hideTimer = setTimeout(() => {
        record.hideTimer = undefined;
        if (this.records.get(id) === record) {
          this.dismiss(id, record, options);
        }
      }, minVisible - elapsed);
      return;
    }

    this.dismiss(id, record, options);
  }

  async hideAll(options: NativeLoaderHideOptions = {}): Promise<void> {
    await Promise.all([...this.records.keys()].map((id) => this.hide({ ...options, id })));
  }

  async setWebViewLayout(options: NativeLoaderWebViewLayout): Promise<void> {
    this.applyWebViewLayout(options);
  }

  /** Synchronous so a reveal applies layout, renders and becomes visible in one turn. */
  private applyWebViewLayout(options: NativeLoaderWebViewLayout): void {
    if (!this.savedBodyStyle) {
      const body = document.body;
      this.savedBodyStyle = {
        paddingTop: body.style.paddingTop,
        paddingRight: body.style.paddingRight,
        paddingBottom: body.style.paddingBottom,
        paddingLeft: body.style.paddingLeft,
      };
    }

    if ((options.mode ?? 'none') === 'none') return;

    // Padding is applied in one step on purpose: transitioning padding would
    // re-run page layout on every frame (layout shift / jank on long pages).
    const body = document.body;
    const insets = options.insets ?? {};
    body.style.paddingTop = `${insets.top ?? 0}px`;
    body.style.paddingRight = `${insets.right ?? 0}px`;
    body.style.paddingBottom = `${insets.bottom ?? 0}px`;
    body.style.paddingLeft = `${insets.left ?? 0}px`;
  }

  async resetWebViewLayout(): Promise<void> {
    if (!this.savedBodyStyle) return;

    const body = document.body;
    body.style.paddingTop = this.savedBodyStyle.paddingTop ?? '';
    body.style.paddingRight = this.savedBodyStyle.paddingRight ?? '';
    body.style.paddingBottom = this.savedBodyStyle.paddingBottom ?? '';
    body.style.paddingLeft = this.savedBodyStyle.paddingLeft ?? '';
    this.savedBodyStyle = undefined;
  }

  async getState(): Promise<NativeLoaderStateResult> {
    const ids = this.renderedRecords().map((record) => record.options.id);
    return {
      showing: ids.length > 0,
      ids,
    };
  }

  async getPluginVersion(): Promise<PluginVersionResult> {
    return {
      version: 'web',
    };
  }

  /** Rendered loaders (including ones fading out), oldest presentation first. */
  private renderedRecords(): LoaderRecord[] {
    return [...this.records.values()]
      .filter((record) => record.element)
      .sort((a, b) => (a.presentedSeq ?? 0) - (b.presentedSeq ?? 0));
  }

  private restoreLayoutIfIdle(options: NativeLoaderHideOptions): void {
    // Only rendered loaders keep the layout; a pending one applies its own when it appears.
    if (this.renderedRecords().length === 0 && options.restoreWebView !== false) {
      void this.resetWebViewLayout();
    }
  }

  private reveal(record: LoaderRecord): void {
    const options = record.options;
    this.ensureRoot();
    if (options.webView) {
      this.applyWebViewLayout(options.webView);
    }

    const element = this.render(options);
    element.classList.add('native-loader--entering');
    element.addEventListener('animationend', (event) => {
      if (event.target === element) element.classList.remove('native-loader--entering');
    });
    this.root?.appendChild(element);
    record.element = element;
    record.shownAt = performance.now();
    this.presentedCounter += 1;
    record.presentedSeq = this.presentedCounter;
    this.applyInteractionMode();
    this.scheduleAutoHide(record);
    this.announce(options.accessibilityLabel || options.message || 'Loading');
  }

  private dismiss(id: string, record: LoaderRecord, options: NativeLoaderHideOptions): void {
    const remove = () => {
      record.leaveTimer = undefined;
      if (this.records.get(id) !== record) return;
      record.element?.remove();
      this.records.delete(id);
      this.applyInteractionMode();
      if (this.liveRegion && this.renderedRecords().length === 0) {
        // Also drop a pending announcement so nothing is read after the loader is gone.
        if (this.announceTimer) clearTimeout(this.announceTimer);
        this.announceTimer = undefined;
        this.liveRegion.textContent = '';
      }
      this.restoreLayoutIfIdle(options);
    };

    if (options.animated === false) {
      remove();
      return;
    }

    record.element?.classList.remove('native-loader--entering');
    record.element?.classList.add('native-loader--leaving');
    record.leaveTimer = setTimeout(remove, EXIT_DURATION_MS);
  }

  private cancelPendingHide(record: LoaderRecord): void {
    if (record.hideTimer) {
      clearTimeout(record.hideTimer);
      record.hideTimer = undefined;
    }
    if (record.leaveTimer) {
      clearTimeout(record.leaveTimer);
      record.leaveTimer = undefined;
      record.element?.classList.remove('native-loader--leaving');
    }
  }

  private scheduleAutoHide(record: LoaderRecord): void {
    const { autoHide, id } = record.options;
    if (autoHide && autoHide > 0) {
      record.timer = setTimeout(() => {
        void this.hide({ id });
      }, autoHide);
    }
  }

  private announce(label: string): void {
    if (!this.liveRegion) return;
    const region = this.liveRegion;
    // Clear first so repeating the same label is announced again.
    region.textContent = '';
    if (this.announceTimer) clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => {
      this.announceTimer = undefined;
      region.textContent = label;
    }, 50);
  }

  private applyProgress(graphic: HTMLElement, progressbar: HTMLElement | undefined, progress: number): void {
    graphic.style.setProperty('--loader-progress', `${progress * 360}deg`);
    graphic.style.setProperty('--loader-progress-ratio', String(progress));
    if (progressbar) {
      progressbar.setAttribute('aria-valuemin', '0');
      progressbar.setAttribute('aria-valuemax', '100');
      progressbar.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
    }
  }

  private normalizeOptions(options: NativeLoaderShowOptions): RequiredOptions {
    return {
      ...options,
      id: options.id || `loader-${Date.now()}-${Math.round(Math.random() * 10000)}`,
      style: options.style ?? 'siri',
      placement: options.placement ?? 'center',
      size: options.size ?? 96,
      thickness: options.thickness ?? 5,
      speed: options.speed ?? 1,
      colors: options.colors?.length ? options.colors : DEFAULT_COLORS,
      interactionMode: options.interactionMode ?? (options.scrimColor ? 'block' : 'passThrough'),
      reducedMotion: options.reducedMotion ?? 'system',
      showDelay: clampTiming(options.showDelay),
      minVisibleDuration: clampTiming(options.minVisibleDuration),
    };
  }

  /** Most recently presented loader; the newest pending one only when nothing is rendered. */
  private currentId(): string | undefined {
    const rendered = this.renderedRecords();
    if (rendered.length > 0) return rendered[rendered.length - 1].options.id;
    const pending = [...this.records.values()].filter((record) => !record.element);
    return pending[pending.length - 1]?.options.id;
  }

  private ensureRoot(): void {
    if (!this.styleElement) {
      this.styleElement = document.createElement('style');
      this.styleElement.textContent = css;
      document.head.appendChild(this.styleElement);
    }

    if (!this.root) {
      this.root = document.createElement('div');
      this.root.className = 'native-loader-root';
      document.body.appendChild(this.root);
    }

    if (!this.liveRegion) {
      // A persistent live region is announced reliably; a freshly inserted
      // `role="status"` element is often skipped by screen readers.
      this.liveRegion = document.createElement('div');
      this.liveRegion.className = 'native-loader-live';
      this.liveRegion.setAttribute('role', 'status');
      this.liveRegion.setAttribute('aria-live', 'polite');
      this.liveRegion.setAttribute('aria-atomic', 'true');
      this.root?.appendChild(this.liveRegion);
    }
  }

  private applyInteractionMode(): void {
    if (!this.root) return;

    // Exiting loaders still count until they are removed, so an unrelated
    // update cannot release blocking before the fade-out ends.
    const visible = this.renderedRecords();
    const blocks = visible.some((record) => record.options.interactionMode === 'block');
    const loaderOnly = visible.some((record) => record.options.interactionMode === 'loaderOnly');
    this.root.style.pointerEvents = blocks ? 'auto' : 'none';
    this.root.dataset.blocking = blocks ? 'true' : 'false';
    this.root.dataset.loaderOnly = loaderOnly ? 'true' : 'false';
    this.setBackgroundBlocked(blocks);
  }

  /**
   * Blocking pointer events alone still lets keyboard and screen reader users
   * reach the page behind the overlay. Make the rest of the page inert and
   * busy while a blocking loader is visible, then restore previous values.
   */
  private setBackgroundBlocked(blocked: boolean): void {
    if (blocked) {
      Array.from(document.body.children).forEach((element) => this.blockBackgroundElement(element));
      if (!this.backgroundObserver && typeof MutationObserver !== 'undefined') {
        // Portals appended to <body> while blocking must be inert too.
        this.backgroundObserver = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            mutation.addedNodes.forEach((node) => {
              if (node instanceof Element && node.parentElement === document.body) {
                this.blockBackgroundElement(node);
              }
            });
          }
        });
        this.backgroundObserver.observe(document.body, { childList: true });
      }
      return;
    }

    this.backgroundObserver?.disconnect();
    this.backgroundObserver = undefined;
    for (const [element, saved] of this.blockedBackground) {
      (element as HTMLElement).inert = saved.inert;
      if (saved.ariaBusy === null) {
        element.removeAttribute('aria-busy');
      } else {
        element.setAttribute('aria-busy', saved.ariaBusy);
      }
    }
    this.blockedBackground.clear();
  }

  private blockBackgroundElement(element: Element): void {
    if (element === this.root || this.blockedBackground.has(element)) return;
    if (element.tagName === 'SCRIPT' || element.tagName === 'STYLE') return;
    const html = element as HTMLElement;
    this.blockedBackground.set(element, {
      inert: Boolean(html.inert),
      ariaBusy: element.getAttribute('aria-busy'),
    });
    html.inert = true;
    element.setAttribute('aria-busy', 'true');
  }

  private render(options: RequiredOptions): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = `native-loader native-loader-${options.placement} native-loader-style-wrapper-${options.style}`;
    wrapper.dataset.id = options.id;
    wrapper.dataset.reducedMotion = options.reducedMotion;
    wrapper.style.setProperty('--loader-size', `${options.size}px`);
    wrapper.style.setProperty('--loader-thickness', `${options.thickness}px`);
    wrapper.style.setProperty('--loader-speed', `${1 / Math.max(0.1, options.speed)}`);
    wrapper.style.setProperty('--loader-color-1', options.colors[0] ?? DEFAULT_COLORS[0]);
    wrapper.style.setProperty('--loader-color-2', options.colors[1] ?? DEFAULT_COLORS[1]);
    wrapper.style.setProperty('--loader-color-3', options.colors[2] ?? DEFAULT_COLORS[2]);
    wrapper.style.setProperty('--loader-color-4', options.colors[3] ?? DEFAULT_COLORS[3]);

    if (options.backgroundColor) {
      wrapper.style.setProperty('--loader-bg', options.backgroundColor);
    }
    if (options.scrimColor) {
      wrapper.style.setProperty('--loader-scrim', options.scrimColor);
    }
    if (options.cornerRadius !== undefined) {
      wrapper.style.setProperty('--loader-radius', `${options.cornerRadius}px`);
    }
    if (options.frame && options.placement === 'custom') {
      wrapper.style.left = `${options.frame.x}px`;
      wrapper.style.top = `${options.frame.y}px`;
      wrapper.style.width = `${options.frame.width}px`;
      wrapper.style.height = `${options.frame.height}px`;
    }

    if (options.style === 'chrome' || options.style === 'siri-v2') {
      const edgeLoader = this.renderGraphic(options);
      this.applyAccessibility(edgeLoader, options);
      wrapper.appendChild(edgeLoader);

      if (options.style === 'siri-v2' && options.message) {
        const message = document.createElement('div');
        message.className = 'native-loader-message native-loader-edge-message';
        message.textContent = options.message;
        wrapper.appendChild(message);
      }
      return wrapper;
    }

    const card = document.createElement('div');
    card.className = 'native-loader-card';
    this.applyAccessibility(card, options);

    const graphic = this.renderGraphic(options);
    graphic.setAttribute('aria-hidden', 'true');
    card.appendChild(graphic);

    if (options.message) {
      const message = document.createElement('div');
      message.className = 'native-loader-message';
      message.textContent = options.message;
      card.appendChild(message);
    }

    wrapper.appendChild(card);
    return wrapper;
  }

  /**
   * Expose the loader as an (in)determinate progress bar. The spoken
   * announcement goes through the persistent live region instead.
   */
  private applyAccessibility(element: HTMLElement, options: RequiredOptions): void {
    element.setAttribute('role', 'progressbar');
    element.setAttribute('aria-label', options.accessibilityLabel || options.message || 'Loading');
    if (options.progress !== undefined) {
      element.setAttribute('aria-valuemin', '0');
      element.setAttribute('aria-valuemax', '100');
      element.setAttribute('aria-valuenow', String(Math.round(Math.max(0, Math.min(1, options.progress)) * 100)));
    }
  }

  private renderGraphic(options: RequiredOptions): HTMLElement {
    if (options.style === 'image' && options.asset?.source) {
      const image = document.createElement('img');
      image.className = 'native-loader-asset';
      image.src = options.asset.source;
      image.alt = '';
      return image;
    }

    const graphic = document.createElement('div');
    graphic.className = `native-loader-graphic native-loader-style-${options.style}`;

    if (options.progress !== undefined) {
      graphic.style.setProperty('--loader-progress', `${Math.max(0, Math.min(1, options.progress)) * 360}deg`);
      graphic.style.setProperty('--loader-progress-ratio', String(Math.max(0, Math.min(1, options.progress))));
      graphic.classList.add('native-loader--determinate');
    }

    const count =
      options.style === 'chrome' || options.style === 'siri-v2'
        ? 0
        : options.style === 'bars'
          ? 5
          : options.style === 'dots'
            ? 3
            : 4;
    for (let index = 0; index < count; index += 1) {
      const child = document.createElement('span');
      child.style.setProperty('--loader-index', String(index));
      graphic.appendChild(child);
    }

    return graphic;
  }
}

const css = `
.native-loader-root {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}

/* While blocking, swallow scroll/zoom gestures so the page behind cannot pan. */
.native-loader-root[data-blocking='true'] {
  touch-action: none;
  overscroll-behavior: contain;
}

.native-loader-live {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.native-loader {
  position: absolute;
  inset: 0;
  display: flex;
  padding: max(env(safe-area-inset-top), 16px) max(env(safe-area-inset-right), 16px) max(env(safe-area-inset-bottom), 16px)
    max(env(safe-area-inset-left), 16px);
  background: var(--loader-scrim, transparent);
  opacity: 1;
  transition: opacity 160ms cubic-bezier(0.23, 1, 0.32, 1);
}

.native-loader-root[data-loader-only='true'] .native-loader-card {
  pointer-events: auto;
}

/* Enter: fade the overlay (incl. scrim), scale only the card so the scrim never shows its edges. */
.native-loader--entering {
  animation: native-loader-fade-in 220ms cubic-bezier(0.23, 1, 0.32, 1) both;
}

.native-loader--entering .native-loader-card {
  animation: native-loader-card-in 220ms cubic-bezier(0.23, 1, 0.32, 1) both;
}

.native-loader-card {
  transition: transform 160ms cubic-bezier(0.23, 1, 0.32, 1);
}

.native-loader--leaving {
  opacity: 0;
}

.native-loader--leaving .native-loader-card {
  transform: scale(0.96);
}

.native-loader-center,
.native-loader-fullscreen {
  align-items: center;
  justify-content: center;
}

.native-loader-top {
  align-items: flex-start;
  justify-content: center;
}

.native-loader-style-wrapper-chrome {
  align-items: flex-start;
  justify-content: stretch;
  padding: max(env(safe-area-inset-top), 0px) 0 0;
}

.native-loader-style-wrapper-siri-v2 {
  align-items: stretch;
  justify-content: stretch;
  padding: 0;
}

.native-loader-bottom {
  align-items: flex-end;
  justify-content: center;
}

.native-loader-left {
  align-items: center;
  justify-content: flex-start;
}

.native-loader-right {
  align-items: center;
  justify-content: flex-end;
}

.native-loader-around {
  align-items: stretch;
  justify-content: stretch;
}

.native-loader-custom {
  inset: auto;
  padding: 0;
  align-items: center;
  justify-content: center;
}

.native-loader-card {
  display: grid;
  place-items: center;
  gap: 12px;
  min-width: calc(var(--loader-size) + 36px);
  min-height: calc(var(--loader-size) + 36px);
  padding: 18px;
  border-radius: var(--loader-radius, 24px);
  color: white;
  background: var(--loader-bg, rgba(10, 12, 18, 0.68));
  box-shadow: 0 16px 50px rgba(0, 0, 0, 0.22);
  -webkit-backdrop-filter: blur(20px) saturate(130%);
  backdrop-filter: blur(20px) saturate(130%);
}

.native-loader-around .native-loader-card {
  width: 100%;
  min-height: 100%;
  border-radius: 0;
  background: transparent;
  box-shadow: inset 0 0 0 var(--loader-thickness) color-mix(in srgb, var(--loader-color-1), transparent 45%);
}

.native-loader-message {
  max-width: 260px;
  font: 600 14px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  text-align: center;
}

.native-loader-edge-message {
  position: absolute;
  left: 50%;
  top: 50%;
  max-width: min(280px, calc(100vw - 48px));
  padding: 10px 16px;
  border-radius: 999px;
  color: white;
  background: rgba(10, 12, 18, 0.58);
  transform: translate(-50%, -50%);
}

.native-loader-graphic,
.native-loader-asset {
  width: var(--loader-size);
  height: var(--loader-size);
}

.native-loader-asset {
  object-fit: contain;
}

.native-loader-graphic {
  position: relative;
}

.native-loader-style-chrome {
  width: 100%;
  height: max(var(--loader-thickness), 3px);
  min-height: 3px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--loader-color-1), transparent 82%);
  box-shadow: 0 0 18px color-mix(in srgb, var(--loader-color-2), transparent 62%);
}

.native-loader-style-chrome::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  width: 42%;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--loader-color-1), var(--loader-color-2), var(--loader-color-3));
  box-shadow: 0 0 16px color-mix(in srgb, var(--loader-color-2), transparent 38%);
  animation: native-loader-chrome calc(1200ms * var(--loader-speed)) ease-in-out infinite;
}

.native-loader-style-chrome.native-loader--determinate::before {
  width: 100%;
  animation: none;
  transform: scaleX(var(--loader-progress-ratio, 0));
  transform-origin: left center;
  transition: transform 200ms cubic-bezier(0.23, 1, 0.32, 1);
}

@property --native-loader-siri-v2-angle {
  syntax: "<angle>";
  initial-value: 0deg;
  inherits: false;
}

.native-loader-style-siri-v2 {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: 0;
  overflow: hidden;
}

.native-loader-style-siri-v2::before,
.native-loader-style-siri-v2::after {
  content: "";
  position: absolute;
  border-radius: clamp(34px, 7vmin, 68px);
  padding: var(--loader-thickness);
  background: conic-gradient(
    from var(--native-loader-siri-v2-angle),
    var(--loader-color-1),
    var(--loader-color-2),
    var(--loader-color-3),
    var(--loader-color-4),
    var(--loader-color-1)
  );
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  animation: native-loader-siri-v2 calc(1600ms * var(--loader-speed)) linear infinite;
}

.native-loader-style-siri-v2::before {
  inset: calc(var(--loader-thickness) * -2.4);
  padding: calc(var(--loader-thickness) * 4);
  filter: blur(calc(var(--loader-thickness) * 2.2));
  opacity: 0.94;
}

.native-loader-style-siri-v2::after {
  inset: 0;
  padding: max(8px, calc(var(--loader-thickness) * 1.15));
  opacity: 0.88;
}

.native-loader-style-siri span {
  position: absolute;
  inset: 18%;
  border-radius: 999px;
  background: radial-gradient(circle at 35% 30%, var(--loader-color-1), var(--loader-color-2) 48%, transparent 70%);
  filter: blur(7px);
  mix-blend-mode: screen;
  animation: native-loader-orb calc(1500ms * var(--loader-speed)) ease-in-out infinite;
  animation-delay: calc(var(--loader-index) * -180ms);
  transform-origin: calc(50% + var(--loader-index) * 8%) 50%;
}

.native-loader-style-orbit span,
.native-loader-style-dots span {
  position: absolute;
  width: 18%;
  height: 18%;
  border-radius: 999px;
  background: var(--loader-color-1);
}

.native-loader-style-orbit {
  animation: native-loader-spin calc(1100ms * var(--loader-speed)) linear infinite;
}

.native-loader-style-orbit span {
  left: 41%;
  top: 4%;
  transform: rotate(calc(var(--loader-index) * 90deg)) translateY(calc(var(--loader-size) * 0.38));
  transform-origin: 50% calc(var(--loader-size) * 0.46);
}

.native-loader-style-ring::before {
  content: "";
  position: absolute;
  inset: 8%;
  border-radius: 999px;
  border: var(--loader-thickness) solid color-mix(in srgb, var(--loader-color-1), transparent 78%);
  border-top-color: var(--loader-color-1);
  border-right-color: var(--loader-color-2);
  animation: native-loader-spin calc(900ms * var(--loader-speed)) linear infinite;
}

.native-loader-style-pulse span {
  position: absolute;
  inset: 18%;
  border-radius: 999px;
  border: var(--loader-thickness) solid var(--loader-color-1);
  animation: native-loader-pulse calc(1500ms * var(--loader-speed)) ease-out infinite;
  animation-delay: calc(var(--loader-index) * 220ms);
}

.native-loader-style-dots {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10%;
}

.native-loader-style-dots span {
  position: static;
  animation: native-loader-bounce calc(760ms * var(--loader-speed)) ease-in-out infinite;
  animation-delay: calc(var(--loader-index) * 110ms);
}

.native-loader-style-bars {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8%;
}

.native-loader-style-bars span {
  width: 10%;
  height: 58%;
  border-radius: 999px;
  background: linear-gradient(var(--loader-color-1), var(--loader-color-2));
  animation: native-loader-bars calc(780ms * var(--loader-speed)) ease-in-out infinite;
  animation-delay: calc(var(--loader-index) * 90ms);
}

.native-loader-style-wave::before,
.native-loader-style-halo::before,
.native-loader-style-lottie::before {
  content: "";
  position: absolute;
  inset: 12%;
  border-radius: 999px;
  background: conic-gradient(from 0deg, var(--loader-color-1), var(--loader-color-2), var(--loader-color-3), var(--loader-color-1));
  mask: radial-gradient(circle, transparent 48%, black 50%);
  animation: native-loader-spin calc(1200ms * var(--loader-speed)) linear infinite;
}

.native-loader-style-wave::after {
  content: "";
  position: absolute;
  left: 8%;
  right: 8%;
  top: 48%;
  height: var(--loader-thickness);
  border-radius: 999px;
  background: linear-gradient(90deg, transparent, var(--loader-color-1), var(--loader-color-3), transparent);
  animation: native-loader-wave calc(1300ms * var(--loader-speed)) ease-in-out infinite;
}

.native-loader-style-halo::before {
  filter: blur(10px);
  mask: none;
  opacity: 0.85;
}

/* reducedMotion: 'pause' always shows a static loader. */
.native-loader[data-reduced-motion='pause'] .native-loader-graphic,
.native-loader[data-reduced-motion='pause'] .native-loader-graphic *,
.native-loader[data-reduced-motion='pause'] .native-loader-graphic::before,
.native-loader[data-reduced-motion='pause'] .native-loader-graphic::after {
  animation: none !important;
}

@media (prefers-reduced-motion: reduce) {
  /* Overlay enter/exit become a short cross-fade without scaling. */
  .native-loader--entering .native-loader-card {
    animation: none;
  }

  .native-loader--leaving .native-loader-card {
    transform: none;
  }

  /* reducedMotion: 'system' (default) swaps spinning/bouncing for a gentle opacity pulse
     (indeterminate) or stops completely (determinate). */
  .native-loader[data-reduced-motion='system'] .native-loader-graphic,
  .native-loader[data-reduced-motion='system'] .native-loader-graphic *,
  .native-loader[data-reduced-motion='system'] .native-loader-graphic::before,
  .native-loader[data-reduced-motion='system'] .native-loader-graphic::after {
    animation: none !important;
  }

  .native-loader[data-reduced-motion='system'] .native-loader-graphic:not(.native-loader--determinate) {
    animation: native-loader-reduced-pulse 1600ms ease-in-out infinite !important;
  }

  /* reducedMotion: 'slow' keeps the motion but slows it down. */
  .native-loader[data-reduced-motion='slow'] .native-loader-graphic,
  .native-loader[data-reduced-motion='slow'] .native-loader-graphic *,
  .native-loader[data-reduced-motion='slow'] .native-loader-graphic::before,
  .native-loader[data-reduced-motion='slow'] .native-loader-graphic::after {
    animation-duration: 3000ms !important;
  }
}

@keyframes native-loader-fade-in {
  from { opacity: 0; }
}

@keyframes native-loader-card-in {
  from { transform: scale(0.96); }
}

@keyframes native-loader-reduced-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

@keyframes native-loader-spin {
  to { transform: rotate(360deg); }
}

@keyframes native-loader-orb {
  0%, 100% { transform: rotate(0deg) scale(0.78); opacity: 0.7; }
  50% { transform: rotate(180deg) scale(1.08); opacity: 1; }
}

@keyframes native-loader-pulse {
  0% { transform: scale(0.2); opacity: 0.85; }
  100% { transform: scale(1.75); opacity: 0; }
}

@keyframes native-loader-bounce {
  0%, 100% { transform: translateY(22%); opacity: 0.45; }
  50% { transform: translateY(-22%); opacity: 1; }
}

@keyframes native-loader-bars {
  0%, 100% { transform: scaleY(0.36); opacity: 0.45; }
  50% { transform: scaleY(1); opacity: 1; }
}

@keyframes native-loader-wave {
  0%, 100% { transform: translateY(-120%) scaleX(0.6); opacity: 0.45; }
  50% { transform: translateY(120%) scaleX(1); opacity: 1; }
}

@keyframes native-loader-chrome {
  0% { transform: translateX(-110%) scaleX(0.72); opacity: 0.62; }
  46% { transform: translateX(128%) scaleX(1.18); opacity: 1; }
  100% { transform: translateX(250%) scaleX(0.8); opacity: 0.72; }
}

@keyframes native-loader-siri-v2 {
  to { --native-loader-siri-v2-angle: 360deg; }
}
`;
