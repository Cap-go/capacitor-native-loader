export function pinIntrinsicCanvasSize(
  canvas: HTMLCanvasElement,
): { update?: () => void; restore: () => void } | undefined {
  if (typeof window === 'undefined') return;
  const { style } = canvas;
  const inlineWidth = style.width;
  const inlineHeight = style.height;
  const autoWidth = !inlineWidth || inlineWidth === 'auto';
  const autoHeight = !inlineHeight || inlineHeight === 'auto';
  if (!autoWidth && !autoHeight) return;

  const computed = window.getComputedStyle(canvas);
  const { width: computedWidth, height: computedHeight, maxWidth, maxHeight, aspectRatio } = computed;
  const constrained = (maxWidth && maxWidth !== 'none') || (maxHeight && maxHeight !== 'none');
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

    // Either maximum can mask growth on both axes. Probe below the cap.
    // Round toward a wider ratio when testing width (and taller for height). A
    // responsive axis cannot shrink merely because the probe rounded its ratio.
    if (constrained && autoWidth && !pinnedWidth && height > 0) {
      canvas.width = Math.max(1, Math.ceil(width / height));
      canvas.height = 1;
      if (parseFloat(window.getComputedStyle(canvas).width) < parseFloat(computedWidth)) pinnedWidth = `${width}px`;
    }
    if (constrained && autoHeight && !pinnedHeight && width > 0) {
      canvas.width = 1;
      canvas.height = Math.max(1, Math.ceil(height / width));
      if (parseFloat(window.getComputedStyle(canvas).height) < parseFloat(computedHeight)) pinnedHeight = `${height}px`;
    }
  } finally {
    restoreBitmap();
  }

  const inlineRatio = style.aspectRatio;
  let pinnedRatio = '';
  let update: (() => void) | undefined;
  const reconcileLimits = constrained && pinnedWidth && pinnedHeight && width > 0 && height > 0;
  // An explicit ratio sizes the border box, while the intrinsic ratio sizes only its content.
  const hasBorderBoxInsets =
    computed.boxSizing === 'border-box' &&
    [
      computed.paddingLeft,
      computed.paddingRight,
      computed.paddingTop,
      computed.paddingBottom,
      computed.borderLeftWidth,
      computed.borderRightWidth,
      computed.borderTopWidth,
      computed.borderBottomWidth,
    ].some((value) => parseFloat(value) > 0);
  // Responsive auto axes otherwise inherit every rounding error from the resized bitmap.
  if (
    (reconcileLimits || (!pinnedWidth && !pinnedHeight && !hasBorderBoxInsets)) &&
    width > 0 &&
    height > 0 &&
    (!aspectRatio || aspectRatio.startsWith('auto'))
  ) {
    pinnedRatio = style.aspectRatio = `${width} / ${height}`;
  }
  if (reconcileLimits) {
    update = () => {
      // Start width-led. A clipped height means the other maximum now binds.
      style.width = pinnedWidth = `${width}px`;
      style.height = pinnedHeight = 'auto';
      const box = window.getComputedStyle(canvas);
      const h = parseFloat(box.height);
      if (h > 0 && parseFloat(box.width) / h > (width / height) * 1.01) {
        style.width = pinnedWidth = 'auto';
        style.height = pinnedHeight = `${height}px`;
      }
    };
    update();
  } else {
    if (pinnedWidth) style.width = pinnedWidth;
    if (pinnedHeight) style.height = pinnedHeight;
  }

  const restore = () => {
    // Restore intrinsic dimensions before removing the pins so restarts use the original layout.
    try {
      restoreBitmap();
    } finally {
      if (pinnedRatio && style.aspectRatio === pinnedRatio) style.aspectRatio = inlineRatio;
      if (pinnedWidth && style.width === pinnedWidth) style.width = inlineWidth;
      if (pinnedHeight && style.height === pinnedHeight) style.height = inlineHeight;
    }
  };
  return { update, restore };
}

// The binding constraint can change even when the canvas itself stays the same size.
export function observeCanvasSize(canvas: HTMLCanvasElement, resize: () => void, observeParent: boolean): () => void {
  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      resize();
    });
  };
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined;
  observer?.observe(canvas);
  if (observeParent && canvas.parentElement) observer?.observe(canvas.parentElement);
  if (!observer) window.addEventListener?.('resize', schedule);
  return () => {
    observer?.disconnect();
    if (!observer) window.removeEventListener?.('resize', schedule);
    if (frame !== undefined) cancelAnimationFrame(frame);
  };
}
