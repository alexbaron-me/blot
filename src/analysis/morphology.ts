/** Binary dilation with a kw x kh rectangular structuring element, centered. */
export function dilate(mask: Uint8Array, w: number, h: number, kw: number, kh: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const hx = Math.floor(kw / 2);
  const hy = Math.floor(kh / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let dy = -hy; dy <= hy && !hit; dy++) {
        const sy = y + dy;
        if (sy < 0 || sy >= h) continue;
        for (let dx = -hx; dx <= hx; dx++) {
          const sx = x + dx;
          if (sx < 0 || sx >= w) continue;
          if (mask[sy * w + sx]) {
            hit = 1;
            break;
          }
        }
      }
      out[y * w + x] = hit;
    }
  }
  return out;
}

/** Binary erosion with a kw x kh rectangular structuring element, centered. */
export function erode(mask: Uint8Array, w: number, h: number, kw: number, kh: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const hx = Math.floor(kw / 2);
  const hy = Math.floor(kh / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let all = 1;
      for (let dy = -hy; dy <= hy && all; dy++) {
        const sy = y + dy;
        if (sy < 0 || sy >= h) {
          all = 0;
          break;
        }
        for (let dx = -hx; dx <= hx; dx++) {
          const sx = x + dx;
          if (sx < 0 || sx >= w || !mask[sy * w + sx]) {
            all = 0;
            break;
          }
        }
      }
      out[y * w + x] = all;
    }
  }
  return out;
}

/**
 * Dilate then erode — merges fragmented bands. Must run after speck filter
 * pass A, never before: closing a speck into a nearby band welds them
 * together and no later area filter can separate them again.
 */
export function morphClose(mask: Uint8Array, w: number, h: number, kw: number, kh: number): Uint8Array {
  return erode(dilate(mask, w, h, kw, kh), w, h, kw, kh);
}
