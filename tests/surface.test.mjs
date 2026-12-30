import { expect, mock, test } from 'bun:test';

const startCanvas = mock(() => {});
const sendCommand = mock(async () => ({}));
const mount = mock(async () => {});
const unmount = mock(async () => {});
mock.module('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
mock.module('@capgo/capacitor-native-surface', () => ({
  NativeSurfaceClient: class {
    constructor(canvas, config) {
      this.canvas = canvas;
      this.config = config;
    }
    async start() {
      startCanvas(this.canvas);
      if (this.config.useWorker !== false) this.canvas.transferControlToOffscreen();
    }
    sendCommand = sendCommand;
    async stop() {}
  },
  NativeViewController: class {
    constructor(_target, config) {
      this.config = config;
    }
    mount() {
      return mount(this.config);
    }
    unmount() {
      return unmount();
    }
  },
}));

const { pinIntrinsicCanvasSize } = await import('../src/surface-sizing.ts');
const { NativeLoaderSurface } = await import('../src/surface.ts');
const { WebLoaderSurfaceRenderer } = await import('../src/surface-web-renderer.ts');

test('failed mounts are cleaned up and all visual setters reach the replacement view', async () => {
  const loader = new NativeLoaderSurface({}, { mode: 'native-view', surfaceId: 'test' });
  mount.mockRejectedValueOnce(new Error('mount failed'));
  await expect(loader.start()).rejects.toThrow('mount failed');
  expect(unmount).toHaveBeenCalledTimes(1);
  await loader.start();
  await loader.setStyle('dots');
  await loader.setProgress(1);
  await loader.setText('Done');
  await loader.setAccentColor('#abc', '#def');
  await loader.setSpeed(2);
  await loader.update({ thickness: 4 });
  expect(mount).toHaveBeenCalledTimes(8);
  expect(mount.mock.calls.at(-1)[0]).toMatchObject({
    surfaceId: 'test',
    options: {
      style: 'dots',
      progress: '1',
      text: 'Done',
      accentColor: '#abc',
      secondaryColor: '#def',
      speed: '2',
      thickness: '4',
    },
  });
  await loader.stop();
});

test('stop cancels queued startup and waits for an in-flight mount before teardown', async () => {
  const loader = new NativeLoaderSurface({}, { mode: 'native-view' });
  mount.mockClear();
  unmount.mockClear();
  await Promise.all([loader.start(), loader.stop()]);
  expect(mount).not.toHaveBeenCalled();
  const entered = Promise.withResolvers();
  const pending = Promise.withResolvers();
  mount.mockImplementationOnce(() => {
    entered.resolve();
    return pending.promise;
  });
  const start = loader.start();
  await entered.promise;
  const stop = loader.stop();
  pending.resolve();
  await Promise.all([start, stop]);
  expect(unmount).toHaveBeenCalledTimes(1);
});

test.each(['', 'auto'])('web canvas stabilizes at DPR 2 with inline sizing %j and starts clear', (size) => {
  const computedSize = (inline, bitmap) => (inline && inline !== 'auto' ? inline : `${bitmap + 12}px`);
  const canvas = Object.assign(new TestCanvas(), {
    style: { width: size, height: size },
    getBoundingClientRect() {
      return { width: this.width * 2, height: this.height * 2 };
    },
  });
  const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: { backgroundColor: 'transparent' } });
  const previous = globalThis.window;
  try {
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: (element) => ({
        width: computedSize(element.style.width, element.width),
        height: computedSize(element.style.height, element.height),
        boxSizing: 'border-box',
        paddingLeft: '5px',
        paddingRight: '5px',
        paddingTop: '5px',
        paddingBottom: '5px',
        borderLeftWidth: '1px',
        borderRightWidth: '1px',
        borderTopWidth: '1px',
        borderBottomWidth: '1px',
      }),
    };
    for (let i = 0; i < 5; i++) renderer.syncCanvasSize();
    expect([canvas.width, canvas.height]).toEqual([600, 300]);
    expect(canvas.style).toEqual({ width: '312px', height: '162px' });
    expect(renderer.state.backgroundColor).toBeUndefined();
    renderer.stop();
    expect(canvas.style).toEqual({ width: size, height: size });
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

class TestCanvas {
  width = 300;
  height = 150;
  getAttribute(axis) {
    return String(this[axis]);
  }
  setAttribute(axis, value) {
    this[axis] = Number(value);
  }
}

test('web pins Chromium’s automatic intrinsic ratio until stop', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '', height: '', aspectRatio: '' };
  try {
    globalThis.window = {
      getComputedStyle: ({ width, height }) => ({
        aspectRatio: 'auto 300 / 150',
        maxWidth: '100%',
        width: `${width}px`,
        height: `${height}px`,
      }),
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    renderer.syncCanvasSize();
    expect(canvas.style.aspectRatio).toBe('300 / 150');
    renderer.stop();
    expect(canvas.style.aspectRatio).toBe('');
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test.each([
  { padding: '10px', paddingLeft: '10px', paddingRight: '10px', paddingTop: '10px', paddingBottom: '10px' },
  { borderBottomWidth: '1px' },
])('responsive border-box canvas keeps its intrinsic content ratio with %j', (edges) => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '100%', height: 'auto', boxSizing: 'border-box', aspectRatio: '', ...edges };
  try {
    globalThis.window = {
      getComputedStyle: () => ({
        ...canvas.style,
        aspectRatio: 'auto 300 / 150',
        width: '333px',
        height: edges.padding ? '176.5px' : '167.5px',
      }),
    };
    const pins = pinIntrinsicCanvasSize(canvas);
    expect(canvas.style.aspectRatio).toBe('');
    pins.restore();
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test.each(['width', 'height'])('min-%s cannot mask intrinsic growth at DPR 2', (axis) => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '', height: '' };
  try {
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: ({ width, height, style }) => {
        const scale = Math.max(1, axis === 'width' ? 600 / width : 300 / height);
        return { width: style.width || `${width * scale}px`, height: style.height || `${height * scale}px` };
      },
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    for (let i = 0; i < 5; i++) {
      renderer.syncCanvasSize();
      expect([canvas.width, canvas.height]).toEqual([1200, 600]);
    }
    renderer.stop();
  } finally {
    globalThis.window = previous;
  }
});

test('a capped border-box preserves padding as the parent shrinks and grows', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '', height: '', aspectRatio: '' };
  let limit = 800;
  try {
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: ({ width, height, style }) => {
        const outer = Math.min(limit, parseFloat(style.width) || width + 20);
        return {
          boxSizing: 'border-box',
          maxWidth: '100%',
          paddingLeft: '10px',
          paddingRight: '10px',
          paddingTop: '10px',
          paddingBottom: '10px',
          width: `${outer}px`,
          height: `${((outer - 20) * height) / width + 20}px`,
        };
      },
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    for (limit of [800, 220, 800]) {
      renderer.syncCanvasSize();
      const outer = Math.min(limit, 320);
      expect(canvas.style.aspectRatio).toBe('');
      expect(window.getComputedStyle(canvas)).toMatchObject({ width: `${outer}px`, height: `${outer / 2 + 10}px` });
      expect([canvas.width, canvas.height]).toEqual([(outer - 20) * 2, outer - 20]);
    }
    renderer.stop();
  } finally {
    globalThis.window = previous;
  }
});

test.each([
  ['3 / 1', 'maxWidth', 500, 300, 100],
  ['1 / 2', 'maxHeight', 400, 200, 400],
  ['1 / 1', 'maxHeight', 160, 160, 160],
])('stylesheet ratio %s respects %s at %ipx', (aspectRatio, cap, limit, expectedWidth, expectedHeight) => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '', height: '', aspectRatio: '' };
  const [a, b] = aspectRatio.split('/').map(Number);
  const ratio = a / b;
  let bound = limit;
  try {
    globalThis.window = {
      getComputedStyle: ({ width, style }) => {
        const w = parseFloat(style.width);
        const h = parseFloat(style.height);
        const maxWidth = cap === 'maxWidth' ? bound : Infinity;
        const maxHeight = cap === 'maxHeight' ? bound : Infinity;
        const autoWidth = h ? Math.min(h, maxHeight) * ratio : Math.min(width, maxHeight * ratio);
        const usedWidth = Math.min(maxWidth, w || autoWidth);
        const usedHeight = Math.min(maxHeight, h || usedWidth / ratio);
        return { aspectRatio, [cap]: '100%', width: `${usedWidth}px`, height: `${usedHeight}px` };
      },
    };
    const pin = pinIntrinsicCanvasSize(canvas);
    canvas.width = expectedWidth * 2;
    canvas.height = expectedHeight * 2;
    pin.update();
    expect(window.getComputedStyle(canvas)).toMatchObject({
      width: `${expectedWidth}px`,
      height: `${expectedHeight}px`,
    });
    bound = 800;
    pin.update();
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: '300px', height: `${300 / ratio}px` });
    pin.restore();
  } finally {
    globalThis.window = previous;
  }
});

test('a changing stylesheet ratio uses the new cap and restores rounded inline lengths', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.width = 320;
  let height = '';
  canvas.style = {
    width: '',
    aspectRatio: '',
    get height() {
      return height;
    },
    set height(value) {
      height = value.endsWith('px') ? `${Number.parseFloat(value).toFixed(3)}px` : value;
    },
  };
  let aspectRatio = '3 / 1';
  try {
    globalThis.window = {
      getComputedStyle: ({ width, style }) => {
        const ratio = parseFloat(aspectRatio);
        const h = Math.min(100, parseFloat(style.height) || (parseFloat(style.width) || width) / ratio);
        const w = parseFloat(style.width) || h * ratio;
        return { aspectRatio, maxHeight: '100px', width: `${w}px`, height: `${h}px` };
      },
    };
    const pin = pinIntrinsicCanvasSize(canvas);
    expect(canvas.style.height).toBe('106.667px');
    pin.restore();
    expect(canvas.style.height).toBe('');

    canvas.width = 300;
    aspectRatio = '4 / 1';
    const restarted = pinIntrinsicCanvasSize(canvas);
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: '300px', height: '75px' });
    aspectRatio = '1 / 1';
    restarted.update();
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: '100px', height: '100px' });
    restarted.restore();
  } finally {
    globalThis.window = previous;
  }
});

test('a 640×360 canvas capped by a 360px parent keeps its 240px minimum height', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.width = 640;
  canvas.height = 360;
  canvas.style = {
    width: '',
    height: '',
    aspectRatio: '',
    get cssText() {
      return '';
    },
    set cssText(value) {
      this.maxWidth = this.maxHeight = value;
    },
  };
  try {
    globalThis.window = {
      getComputedStyle: ({ width, height, style }) => {
        const ratio = width / height;
        const h = parseFloat(style.height);
        const w = Math.min(style.maxWidth === 'none' ? Infinity : 360, parseFloat(style.width) || h * ratio || width);
        return {
          maxWidth: '100%',
          minHeight: '240px',
          width: `${w}px`,
          height: `${Math.max(240, h || w / ratio)}px`,
        };
      },
    };
    const pin = pinIntrinsicCanvasSize(canvas);
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: '360px', height: '240px' });
    pin.restore();
  } finally {
    globalThis.window = previous;
  }
});

test.each(['Width', 'Height'])('a minimum above max%s preserves a square ratio as the parent grows', (axis) => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.width = 100;
  canvas.height = 200;
  let limit = 120;
  canvas.style = {
    width: '',
    height: '',
    aspectRatio: '',
    maxWidth: '',
    maxHeight: '',
    get cssText() {
      return JSON.stringify([this.maxWidth, this.maxHeight]);
    },
    set cssText(value) {
      [this.maxWidth, this.maxHeight] = JSON.parse(value);
    },
  };
  try {
    globalThis.window = {
      getComputedStyle: ({ width, style }) => {
        const clamp = (value) => Math.max(170, style[`max${axis}`] === 'none' ? value : Math.min(limit, value));
        const w = parseFloat(style.width);
        const h = parseFloat(style.height);
        const size = clamp(w || h || width);
        return {
          aspectRatio: '1 / 1',
          [`max${axis}`]: '100%',
          [`min${axis}`]: '170px',
          width: `${axis === 'Width' ? size : w || size}px`,
          height: `${axis === 'Height' ? size : h || size}px`,
        };
      },
    };
    const pin = pinIntrinsicCanvasSize(canvas);
    canvas.width = canvas.height = 340;
    for (limit of [120, 400]) {
      pin.update();
      expect(window.getComputedStyle(canvas)).toMatchObject({ width: '170px', height: '170px' });
    }
    pin.restore();
    expect(canvas.style).toMatchObject({ width: '', height: '', maxWidth: '', maxHeight: '' });
  } finally {
    globalThis.window = previous;
  }
});

test('a capped border-box respects a square stylesheet aspect-ratio', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '', height: '', aspectRatio: '' };
  let limit = 220;
  try {
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: ({ width, style }) => {
        const outer = Math.min(limit, parseFloat(style.width) || width + 20);
        return {
          boxSizing: 'border-box',
          maxWidth: '100%',
          aspectRatio: '1 / 1',
          paddingLeft: '10px',
          paddingRight: '10px',
          paddingTop: '10px',
          paddingBottom: '10px',
          width: `${outer}px`,
          height: `${parseFloat(style.height) || outer}px`,
        };
      },
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    for (limit of [220, 800, 160]) {
      renderer.syncCanvasSize();
      const outer = Math.min(limit, 320);
      expect(window.getComputedStyle(canvas)).toMatchObject({ width: `${outer}px`, height: `${outer}px` });
      expect([canvas.width, canvas.height]).toEqual([(outer - 20) * 2, (outer - 20) * 2]);
    }
    renderer.stop();
  } finally {
    globalThis.window = previous;
  }
});

test.each([0, 120, 360])('capped native border-box ignores bitmap changes with min-width %ipx', (minimum) => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = {
    width: '',
    height: '',
    aspectRatio: '',
    maxWidth: '100%',
    maxHeight: '100%',
    get cssText() {
      return JSON.stringify([this.maxWidth, this.maxHeight]);
    },
    set cssText(value) {
      [this.maxWidth, this.maxHeight] = JSON.parse(value);
    },
  };
  let limit = 100;
  let heightLimit = 400;
  try {
    globalThis.window = {
      getComputedStyle: ({ width, height, style }) => {
        const cap = style.maxWidth === 'none' ? Infinity : limit;
        const maxHeight = style.maxHeight === 'none' ? Infinity : heightLimit;
        const outer = Math.max(minimum, Math.min(cap, parseFloat(style.width) || width + 20));
        const tall = parseFloat(style.height) || ((outer - 20) * height) / width + 20;
        return {
          boxSizing: 'border-box',
          maxWidth: style.maxWidth,
          maxHeight: style.maxHeight,
          paddingLeft: '10px',
          paddingRight: '10px',
          paddingTop: '10px',
          paddingBottom: '10px',
          width: `${outer}px`,
          height: `${Math.min(maxHeight, tall)}px`,
        };
      },
    };
    const pin = pinIntrinsicCanvasSize(canvas);
    for (limit of [100, 200, 600, 100]) {
      const w = Math.max(minimum, Math.min(limit, 320));
      const h = w / 2 + 10;
      pin.update();
      for (const dpr of [2, 3]) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        expect(canvas.style).toMatchObject({ width: `${w}px`, height: `${h}px` });
        pin.update();
        expect(canvas.style).toMatchObject({ width: `${w}px`, height: `${h}px` });
      }
    }
    limit = 600;
    heightLimit = 100;
    pin.update();
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: `${Math.max(minimum, 180)}px`, height: '100px' });
    pin.restore();
    expect(canvas.style).toMatchObject({ width: '', height: '', maxWidth: '100%', maxHeight: '100%' });
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
  } finally {
    globalThis.window = previous;
  }
});

test('start and resize draw the synced bitmap before the next animation tick', () => {
  const { window, requestAnimationFrame, cancelAnimationFrame, ResizeObserver } = globalThis;
  const canvas = new TestCanvas();
  canvas.style = { width: '100%', height: '100%' };
  const frames = [];
  let schedule;
  let width = 300;
  try {
    globalThis.window = { getComputedStyle: () => ({ width: `${width}px`, height: '150px' }) };
    globalThis.ResizeObserver = class {
      constructor(callback) {
        schedule = callback;
      }
      observe() {}
      disconnect() {}
    };
    globalThis.requestAnimationFrame = (callback) => frames.push(callback);
    globalThis.cancelAnimationFrame = () => {};
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    const draws = [];
    renderer.renderFrame = () => draws.push(canvas.width);
    renderer.start();
    expect(draws).toEqual([300]);
    width = 400;
    schedule();
    frames.pop()();
    expect(draws).toEqual([300, 400]);
    renderer.stop();
  } finally {
    Object.assign(globalThis, { window, requestAnimationFrame, cancelAnimationFrame, ResizeObserver });
  }
});

test('web resizes a bordered responsive canvas without accumulating rounding drift at DPR 1', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '100%', height: 'auto', aspectRatio: '' };
  let container = 364;
  try {
    globalThis.window = {
      devicePixelRatio: 1,
      getComputedStyle: ({ width, height, style }) => ({
        boxSizing: 'border-box',
        aspectRatio: style.aspectRatio || `auto ${width} / ${height}`,
        paddingLeft: '0px',
        paddingRight: '0px',
        paddingTop: '0px',
        paddingBottom: '0px',
        borderLeftWidth: '1px',
        borderRightWidth: '1px',
        borderTopWidth: '1px',
        borderBottomWidth: '1px',
        width: `${container}px`,
        height: `${2 + ((container - 2) * height) / width}px`,
      }),
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    for (; container <= 1024; container += 11) {
      renderer.syncCanvasSize();
      // The 2:1 content excludes both borders and rounds to even bitmap dimensions.
      expect(canvas.height).toBe(Math.round((container - 2) / 4) * 2);
    }
    expect(canvas.style.aspectRatio).toBe('');
    expect([canvas.width, canvas.height]).toEqual([1022, 512]);
    renderer.stop();
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('web scales a tiny responsive bitmap proportionally before expanding at DPR 2', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '100%', height: 'auto', aspectRatio: '' };
  let container = 20;
  try {
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: ({ width, height, style }) => ({
        aspectRatio: style.aspectRatio || 'auto 300 / 150',
        width: `${container}px`,
        height: `${style.aspectRatio === '300 / 150' ? container / 2 : (container * height) / width}px`,
      }),
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    renderer.syncCanvasSize();
    expect([canvas.width, canvas.height]).toEqual([128, 64]);
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: '20px', height: '10px' });
    container = 300;
    renderer.syncCanvasSize();
    expect([canvas.width, canvas.height]).toEqual([600, 300]);
    expect(window.getComputedStyle(canvas)).toMatchObject({ width: '300px', height: '150px' });
    renderer.stop();
    expect(canvas.style).toEqual({ width: '100%', height: 'auto', aspectRatio: '' });
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('web preserves stylesheet width and auto height after DPR 2 bitmap rounding', () => {
  const previous = globalThis.window;
  const canvas = new TestCanvas();
  canvas.style = { width: '', height: '' };
  canvas.style.aspectRatio = '';
  let container = 333;
  try {
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: ({ width, height, style }) => ({
        width: style.width || `${container}px`,
        height: style.height || `${(container * height) / width}px`,
      }),
    };
    const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: {} });
    renderer.syncCanvasSize();
    expect([canvas.width, canvas.height]).toEqual([666, 334]);
    container = 222;
    renderer.syncCanvasSize();
    expect([canvas.width, canvas.height]).toEqual([444, 222]);
    expect(window.getComputedStyle(canvas).height).toBe('111px');
    expect(canvas.style.aspectRatio).toBe('300 / 150');
    renderer.stop();
    expect(canvas.style).toEqual({ width: '', height: '', aspectRatio: '' });
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test.each([
  [600, '400', 'none', 'width'],
  [600, '400', '100%', 'width'],
  [200, '400', '100%', 'width'],
  [200, 'auto', '100%', 'width'],
  [200, '400', '100vh', 'width'],
  [600, '100', '100%', 'height'],
])(
  'canvas in %i×%s with max-height %s starts with %s and reconciles on resize',
  (containerWidth, containerHeight, maxHeight, axis) => {
    const previous = globalThis.window;
    const canvas = new TestCanvas();
    canvas.style = { width: '', height: '', aspectRatio: '' };
    let limitWidth = containerWidth;
    let limitHeight = maxHeight === '100vh' ? 760 : Number(containerHeight) || Infinity;
    try {
      globalThis.window = {
        getComputedStyle: ({ width, height, style }) => {
          const scale = Math.min(1, limitWidth / width, limitHeight / height);
          let usedWidth = width * scale;
          let usedHeight = height * scale;
          if (style.width && style.width !== 'auto') {
            usedWidth = Math.min(limitWidth, parseFloat(style.width));
            usedHeight = Math.min(limitHeight, (usedWidth * height) / width);
          }
          if (style.height && style.height !== 'auto') {
            usedHeight = Math.min(limitHeight, parseFloat(style.height));
            if (style.width === 'auto') usedWidth = Math.min(limitWidth, (usedHeight * width) / height);
          }
          return { maxWidth: '100%', maxHeight, width: `${usedWidth}px`, height: `${usedHeight}px` };
        },
      };
      const pin = pinIntrinsicCanvasSize(canvas);
      expect(canvas.style[axis]).toBe(axis === 'width' ? '300px' : '150px');
      expect(canvas.style.aspectRatio).toBe('300 / 150');
      canvas.width = 400;
      canvas.height = 200;
      const sizes =
        axis === 'height'
          ? [
              [200, 400],
              [600, 100],
            ]
          : [
              [600, 100],
              [200, 400],
            ];
      for (const [w, h] of sizes) {
        limitWidth = w;
        limitHeight = maxHeight === '100%' ? h : Infinity;
        pin.update();
        const clipped = w === 200 || limitHeight === 100;
        expect(window.getComputedStyle(canvas)).toMatchObject({
          width: clipped ? '200px' : '300px',
          height: clipped ? '100px' : '150px',
        });
      }
      limitWidth = 600;
      limitHeight = 400;
      pin.update();
      expect(window.getComputedStyle(canvas)).toMatchObject({ width: '300px', height: '150px' });
      pin.restore();
      expect(canvas.style).toEqual({ width: '', height: '', aspectRatio: '' });
      expect([canvas.width, canvas.height]).toEqual([300, 150]);
    } finally {
      if (previous === undefined) delete globalThis.window;
      else globalThis.window = previous;
    }
  },
);

test.each([100, 200])(
  'native max-width at %ipx allows growth only up to the original intrinsic width',
  async (initial) => {
    const previousCanvas = globalThis.HTMLCanvasElement;
    const previousWindow = globalThis.window;
    let container = initial;
    try {
      globalThis.HTMLCanvasElement = TestCanvas;
      globalThis.window = {
        getComputedStyle: ({ width, height, style }) => {
          const usedWidth = Math.min(container, parseFloat(style.width) || width);
          return {
            maxWidth: '100%',
            width: `${usedWidth}px`,
            height: style.height === 'auto' || !style.height ? `${(usedWidth * height) / width}px` : style.height,
          };
        },
      };
      const canvas = new TestCanvas();
      canvas.style = { width: '', height: '' };
      const loader = new NativeLoaderSurface(canvas);
      await loader.start();
      canvas.width = initial * 2;
      canvas.height = initial;
      expect(window.getComputedStyle(canvas)).toMatchObject({ width: `${initial}px`, height: `${initial / 2}px` });
      container = 600;
      expect(window.getComputedStyle(canvas)).toMatchObject({ width: '300px', height: '150px' });
      await loader.stop();
      expect(canvas.style).toEqual({ width: '', height: '' });
      expect([canvas.width, canvas.height]).toEqual([300, 150]);
    } finally {
      if (previousCanvas === undefined) delete globalThis.HTMLCanvasElement;
      else globalThis.HTMLCanvasElement = previousCanvas;
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    }
  },
);

test.each([
  ['none', 300],
  ['block', 301],
])('native canvas keeps auto height responsive from display %s with a %i×150 bitmap', async (display, width) => {
  const previousCanvas = globalThis.HTMLCanvasElement;
  const previousWindow = globalThis.window;
  try {
    globalThis.HTMLCanvasElement = TestCanvas;
    let containerWidth = 600;
    globalThis.window = {
      getComputedStyle: ({ style, width, height }) => {
        if (style.display === 'none') return { ...style };
        return {
          maxHeight: '100%',
          width: `${containerWidth}px`,
          height: style.height === 'auto' ? `${(containerWidth * height) / width}px` : style.height,
        };
      },
    };
    const canvas = new HTMLCanvasElement();
    canvas.width = width;
    canvas.style = { width: '100%', height: 'auto', display };
    const loader = new NativeLoaderSurface(canvas);
    await loader.start();
    canvas.style.display = 'block';
    for (containerWidth of [600, 300]) {
      expect(parseFloat(window.getComputedStyle(canvas).height)).toBeCloseTo((containerWidth * 150) / width);
    }
    expect(canvas.style.height).toBe('auto');
    await loader.stop();
  } finally {
    if (previousCanvas === undefined) delete globalThis.HTMLCanvasElement;
    else globalThis.HTMLCanvasElement = previousCanvas;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test.each([
  ['block', ''],
  ['none', ''],
  ['none', 'auto'],
])('native canvas stays stable at DPR 2 across restarts from display %s and inline size %j', async (display, size) => {
  const previousCanvas = globalThis.HTMLCanvasElement;
  const previousWindow = globalThis.window;
  try {
    globalThis.HTMLCanvasElement = TestCanvas;
    const computedSize = (canvas, axis) => {
      const inline = canvas.style[axis];
      if (inline && inline !== 'auto') return inline;
      return canvas.style.display === 'none' ? 'auto' : `${canvas[axis]}px`;
    };
    globalThis.window = {
      devicePixelRatio: 2,
      getComputedStyle: (canvas) => ({
        width: computedSize(canvas, 'width'),
        height: computedSize(canvas, 'height'),
      }),
    };
    const canvas = new HTMLCanvasElement();
    canvas.style = { width: size, height: size, display };
    const loader = new NativeLoaderSurface(canvas);
    for (let cycle = 0; cycle < 2; cycle++) {
      canvas.style.display = display;
      startCanvas.mockImplementationOnce((target) => {
        target.style.display = 'block';
        for (let i = 0; i < 5; i++) {
          const layout = window.getComputedStyle(target);
          target.width = parseFloat(layout.width) * window.devicePixelRatio;
          target.height = parseFloat(layout.height) * window.devicePixelRatio;
        }
      });
      await loader.start();
      expect([canvas.width, canvas.height]).toEqual([600, 300]);
      expect(canvas.style).toEqual({ width: '300px', height: '150px', display: 'block' });
      await loader.stop();
      expect(canvas.style).toEqual({ width: size, height: size, display: 'block' });
      expect([canvas.width, canvas.height]).toEqual([300, 150]);
    }
  } finally {
    if (previousCanvas === undefined) delete globalThis.HTMLCanvasElement;
    else globalThis.HTMLCanvasElement = previousCanvas;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('canvas mode can restart on the same canvas unless worker transfer is requested', async () => {
  const previous = globalThis.HTMLCanvasElement;
  try {
    globalThis.HTMLCanvasElement = class {
      transferred = false;
      transferControlToOffscreen() {
        if (this.transferred) throw new DOMException('Already transferred', 'InvalidStateError');
        this.transferred = true;
      }
    };
    const canvas = new HTMLCanvasElement();
    const loader = new NativeLoaderSurface(canvas);
    await loader.start();
    const options = { style: 'dots' };
    const pending = loader.update(options);
    options.style = 'bars';
    await pending;
    expect(loader.style).toBe('dots');
    expect(sendCommand).toHaveBeenLastCalledWith('update', { style: 'dots' });
    await loader.stop();
    await loader.start();
    await loader.stop();
    expect(canvas.transferred).toBe(false);

    const workerLoader = new NativeLoaderSurface(canvas, { useWorker: true });
    await workerLoader.start();
    expect(canvas.transferred).toBe(true);
    await workerLoader.stop();
  } finally {
    if (previous === undefined) delete globalThis.HTMLCanvasElement;
    else globalThis.HTMLCanvasElement = previous;
  }
});

test('native view bursts queue only one follow-up mount with the latest state', async () => {
  const loader = new NativeLoaderSurface({}, { mode: 'native-view' });
  await loader.start();
  mount.mockClear();
  const entered = Promise.withResolvers();
  const pending = Promise.withResolvers();
  mount.mockImplementationOnce(() => {
    entered.resolve();
    return pending.promise;
  });
  const first = loader.setText('Starting');
  await entered.promise;
  const updates = Array.from({ length: 100 }, (_, i) => loader.setProgress((i + 1) / 100));
  updates.push(loader.setText('Done'));
  pending.resolve();
  await Promise.all([first, ...updates]);
  expect(mount).toHaveBeenCalledTimes(2);
  expect(mount.mock.calls.at(-1)[0].options).toMatchObject({ progress: '1', text: 'Done' });
  await loader.stop();
});

test('a queued update retries a failed remount only while started', async () => {
  const loader = new NativeLoaderSurface({}, { mode: 'native-view' });
  mount.mockClear();
  await loader.setText('Before');
  expect(mount).not.toHaveBeenCalled();
  await loader.start();
  const entered = Promise.withResolvers();
  const pending = Promise.withResolvers();
  mount.mockImplementationOnce(() => {
    entered.resolve();
    return pending.promise;
  });
  const first = loader.setText('Starting');
  await entered.promise;
  const second = loader.setText('Done');
  pending.reject(new Error('replacement failed'));
  await expect(first).rejects.toThrow('replacement failed');
  await second;
  expect(mount).toHaveBeenCalledTimes(3);
  expect(mount.mock.calls.at(-1)[0].options.text).toBe('Done');
  await loader.stop();
  await loader.setText('After');
  expect(mount).toHaveBeenCalledTimes(3);
});
