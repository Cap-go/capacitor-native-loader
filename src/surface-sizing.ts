export function canvasInsets(layout: CSSStyleDeclaration): { x: number; y: number } {
  if (layout.boxSizing !== 'border-box') return { x: 0, y: 0 };
  const px = (value: string) => parseFloat(value) || 0;
  return {
    x: px(layout.paddingLeft) + px(layout.paddingRight) + px(layout.borderLeftWidth) + px(layout.borderRightWidth),
    y: px(layout.paddingTop) + px(layout.paddingBottom) + px(layout.borderTopWidth) + px(layout.borderBottomWidth),
  };
}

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

  const { x, y } = canvasInsets(computed);
  const cappedIntrinsic = constrained && autoWidth && autoHeight && width > 0 && height > 0;
  const cappedBorderBox = cappedIntrinsic && (!aspectRatio || aspectRatio.startsWith('auto')) && (x > 0 || y > 0);
  const naturalWidth = `${width + x}px`;
  const naturalHeight = `${height + y}px`;
  // Grow past CSS minimums without changing the intrinsic ratio, even for odd dimensions.
  const scale = Math.max(
    2,
    width > 0 ? Math.ceil(((parseFloat(computedWidth) || 0) - x) / width) * 2 : 0,
    height > 0 ? Math.ceil(((parseFloat(computedHeight) || 0) - y) / height) * 2 : 0,
  );
  const hiddenIntrinsic = computedWidth === 'auto' && computedHeight === 'auto';
  let pinnedWidth = '';
  let pinnedHeight = '';
  try {
    canvas.width = width * scale;
    canvas.height = height * scale;
    const grown = window.getComputedStyle(canvas);
    if (autoWidth && (hiddenIntrinsic || grown.width !== computedWidth)) {
      pinnedWidth = computedWidth === 'auto' ? naturalWidth : computedWidth;
    }
    if (autoHeight && (hiddenIntrinsic || grown.height !== computedHeight)) {
      pinnedHeight = computedHeight === 'auto' ? naturalHeight : computedHeight;
    }

    // Either maximum can mask growth on both axes. Probe below the cap.
    // Round toward a wider ratio when testing width (and taller for height). A
    // responsive axis cannot shrink merely because the probe rounded its ratio.
    if (constrained && autoWidth && !pinnedWidth && height > 0) {
      canvas.width = Math.max(1, Math.ceil(width / height));
      canvas.height = 1;
      if (parseFloat(window.getComputedStyle(canvas).width) < parseFloat(computedWidth)) pinnedWidth = naturalWidth;
    }
    if (constrained && autoHeight && !pinnedHeight && width > 0) {
      canvas.width = 1;
      canvas.height = Math.max(1, Math.ceil(height / width));
      if (parseFloat(window.getComputedStyle(canvas).height) < parseFloat(computedHeight)) pinnedHeight = naturalHeight;
    }
    // A minimum at or above a maximum masks both probes. Check for intrinsic
    // axes without the caps, while leaving stylesheet width and height in force.
    const hasMinimum = parseFloat(computed.minWidth) > 0 || parseFloat(computed.minHeight) > 0;
    if (cappedIntrinsic && (cappedBorderBox || hasMinimum) && (!pinnedWidth || !pinnedHeight)) {
      const css = style.cssText;
      try {
        style.maxWidth = style.maxHeight = 'none';
        canvas.width = width * scale;
        canvas.height = height * scale;
        const { width: largeWidth, height: largeHeight } = window.getComputedStyle(canvas);
        restoreBitmap();
        const original = window.getComputedStyle(canvas);
        if (largeWidth !== original.width && largeHeight !== original.height) {
          pinnedWidth = naturalWidth;
          pinnedHeight = naturalHeight;
        }
      } finally {
        style.cssText = css;
      }
    }
  } finally {
    restoreBitmap();
  }

  const inlineRatio = style.aspectRatio;
  let pinnedRatio = '';
  let update: (() => void) | undefined;
  const reconcileLimits = cappedIntrinsic && pinnedWidth && pinnedHeight;
  // An explicit ratio sizes the border box, while the intrinsic ratio sizes only its content.
  // Responsive auto axes otherwise inherit every rounding error from the resized bitmap.
  if (
    x === 0 &&
    y === 0 &&
    (reconcileLimits || (!pinnedWidth && !pinnedHeight)) &&
    width > 0 &&
    height > 0 &&
    (!aspectRatio || aspectRatio.startsWith('auto'))
  ) {
    style.aspectRatio = `${width} / ${height}`;
    pinnedRatio = style.aspectRatio;
  }
  if (reconcileLimits && cappedBorderBox) {
    update = () => {
      // Let CSS clamp each natural axis independently, including percentage
      // bounds and conflicting minimums. Only the content scales with the bitmap.
      const box = window.getComputedStyle(canvas);
      const { x, y } = canvasInsets(box);
      style.width = `${width + x}px`;
      style.height = `${height + y}px`;
      const measured = window.getComputedStyle(canvas);
      const sx = (parseFloat(measured.width) - x) / width;
      const sy = (parseFloat(measured.height) - y) / height;
      const shrink = Math.min(sx, sy);
      const factor = shrink < 1 ? Math.max(0, shrink) : Math.max(sx, sy);
      // CSS still enforces the opposite bound if the ratio cannot fit both.
      style.width = `${width * factor + x}px`;
      style.height = `${height * factor + y}px`;
      pinnedWidth = style.width;
      pinnedHeight = style.height;
    };
    update();
  } else if (reconcileLimits) {
    update = () => {
      style.width = naturalWidth;
      style.height = 'auto';
      const box = window.getComputedStyle(canvas);
      const currentRatio = box.aspectRatio;
      const explicit =
        currentRatio && !currentRatio.startsWith('auto') ? currentRatio.split('/').map(parseFloat) : undefined;
      const ratio = explicit ? explicit[0] / (explicit[1] ?? 1) : width / height;
      const ledWidth = parseFloat(box.width);
      const w = ledWidth - (explicit ? 0 : x);
      const h = parseFloat(box.height) - (explicit ? 0 : y);
      // A height cap can shrink the width, and a minimum height can expand it.
      // Let CSS resolve percentage limits and give minimums precedence.
      if (h > 0 && (w > h * ratio * 1.01 || (parseFloat(box.minHeight) > 0 && h * ratio > w * 1.01))) {
        style.width = 'auto';
        style.height = explicit ? `${(width + x) / ratio}px` : naturalHeight;
        if (Math.abs(parseFloat(window.getComputedStyle(canvas).width) - ledWidth) < 0.5) {
          style.width = naturalWidth;
          style.height = 'auto';
        }
      }
      pinnedWidth = style.width;
      pinnedHeight = style.height;
    };
    update();
  } else {
    if (pinnedWidth) {
      style.width = pinnedWidth;
      pinnedWidth = style.width;
    }
    if (pinnedHeight) {
      style.height = pinnedHeight;
      pinnedHeight = style.height;
    }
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
