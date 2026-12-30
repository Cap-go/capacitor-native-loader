import { expect, mock, test } from 'bun:test';

const mount = mock(async () => {});
const unmount = mock(async () => {});
mock.module('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
mock.module('@capgo/capacitor-native-surface', () => ({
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

test('intrinsic canvas dimensions stabilize at 2x and transparent starts clear', () => {
  const canvas = {
    width: 300,
    height: 150,
    style: {},
    getBoundingClientRect() {
      return {
        width: parseFloat(this.style.width) || this.width,
        height: parseFloat(this.style.height) || this.height,
      };
    },
  };
  const renderer = new WebLoaderSurfaceRenderer(canvas, { alpha: true, state: { backgroundColor: 'transparent' } });
  const previous = globalThis.window;
  try {
    globalThis.window = { devicePixelRatio: 2 };
    for (let i = 0; i < 5; i++) renderer.syncCanvasSize();
    expect([canvas.width, canvas.height]).toEqual([600, 300]);
    expect(renderer.state.backgroundColor).toBeUndefined();
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
