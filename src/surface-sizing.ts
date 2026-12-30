export function pinIntrinsicCanvasSize(canvas: HTMLCanvasElement): (() => void) | undefined {
  if (typeof window === 'undefined') return;
  const { style } = canvas;
  const inlineWidth = style.width;
  const inlineHeight = style.height;
  const autoWidth = !inlineWidth || inlineWidth === 'auto';
  const autoHeight = !inlineHeight || inlineHeight === 'auto';
  if (!autoWidth && !autoHeight) return;

  const { width: computedWidth, height: computedHeight, maxWidth, maxHeight } = window.getComputedStyle(canvas);
  const { width, height } = canvas;
  const originalWidth = canvas.getAttribute('width');
  const originalHeight = canvas.getAttribute('height');
  const restoreBitmap = () => {
    if (originalWidth === null) canvas.removeAttribute('width');
    else canvas.setAttribute('width', originalWidth);
    if (originalHeight === null) canvas.removeAttribute('height');
    else canvas.setAttribute('height', originalHeight);
  };

  // Probe before transfer or DPR rounding. Doubling preserves the ratio for odd dimensions too.
  const hiddenIntrinsic = computedWidth === 'auto' && computedHeight === 'auto';
  let pinnedWidth = '';
  let pinnedHeight = '';
  try {
    canvas.width = width * 2;
    canvas.height = height * 2;
    const grown = window.getComputedStyle(canvas);
    if (autoWidth && (hiddenIntrinsic || grown.width !== computedWidth)) {
      pinnedWidth = computedWidth === 'auto' ? `${width}px` : computedWidth;
    }
    if (autoHeight && (hiddenIntrinsic || grown.height !== computedHeight)) {
      pinnedHeight = computedHeight === 'auto' ? `${height}px` : computedHeight;
    }

    // A CSS maximum can mask growth. Probe below the cap and pin only the constrained
    // axis to its natural size so the other axis can still follow the aspect ratio.
    const cappedWidth = autoWidth && !pinnedWidth && maxWidth && maxWidth !== 'none';
    const cappedHeight = autoHeight && !pinnedHeight && maxHeight && maxHeight !== 'none';
    // Round toward a wider ratio when testing width (and taller for height). A
    // responsive axis cannot shrink merely because the probe rounded its ratio.
    if (cappedWidth && height > 0) {
      canvas.width = Math.max(1, Math.ceil(width / height));
      canvas.height = 1;
      if (parseFloat(window.getComputedStyle(canvas).width) < parseFloat(computedWidth)) pinnedWidth = `${width}px`;
    }
    if (cappedHeight && width > 0) {
      canvas.width = 1;
      canvas.height = Math.max(1, Math.ceil(height / width));
      if (parseFloat(window.getComputedStyle(canvas).height) < parseFloat(computedHeight)) pinnedHeight = `${height}px`;
    }

    if (cappedWidth && cappedHeight && pinnedWidth && pinnedHeight) {
      // A one-pixel height removes the height constraint from the width probe.
      // If the canvas can now grow wider, max-height was the binding limit.
      canvas.width = width * 2;
      canvas.height = 1;
      if (parseFloat(window.getComputedStyle(canvas).width) > parseFloat(computedWidth)) pinnedWidth = '';
      else pinnedHeight = '';
    }
  } finally {
    restoreBitmap();
  }
  if (pinnedWidth) style.width = pinnedWidth;
  if (pinnedHeight) style.height = pinnedHeight;

  return () => {
    // Restore intrinsic dimensions before removing the pins so restarts use the original layout.
    try {
      restoreBitmap();
    } finally {
      if (pinnedWidth && style.width === pinnedWidth) style.width = inlineWidth;
      if (pinnedHeight && style.height === pinnedHeight) style.height = inlineHeight;
    }
  };
}
