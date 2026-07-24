import type { BlotData } from '../types';
import { makeBlotData } from '../types';

/**
 * Single-pass bilinear rotation around image centre, expanded canvas.
 * Bilinear cannot overshoot at sharp band edges the way bicubic does, so no
 * ringing, no invented intensities beside bands.
 *
 * Never crop -> rotate -> crop: that double-resamples and adds blur. Rotate
 * the full-resolution BlotData once, then crop is a separate, lossless step.
 */
export function warpRotate(src: BlotData, angleDeg: number): BlotData {
  if (Math.abs(angleDeg) < 0.02) return src;

  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const { w, h, data } = src;

  const newW = Math.ceil(Math.abs(w * cos) + Math.abs(h * sin));
  const newH = Math.ceil(Math.abs(w * sin) + Math.abs(h * cos));

  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const ncx = (newW - 1) / 2;
  const ncy = (newH - 1) / 2;

  const out = new Float32Array(newW * newH);

  for (let y = 0; y < newH; y++) {
    for (let x = 0; x < newW; x++) {
      const dx = x - ncx;
      const dy = y - ncy;
      // Inverse rotation: find the source coordinate that maps to this output pixel.
      const sx = cx + dx * cos + dy * sin;
      const sy = cy - dx * sin + dy * cos;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || x0 >= w || y0 < 0 || y0 >= h) continue; // outside source: leaves 0

      const x1 = Math.min(x0 + 1, w - 1);
      const y1 = Math.min(y0 + 1, h - 1);
      const fx = sx - x0;
      const fy = sy - y0;

      const v00 = data[y0 * w + x0];
      const v10 = data[y0 * w + x1];
      const v01 = data[y1 * w + x0];
      const v11 = data[y1 * w + x1];
      const v0 = v00 * (1 - fx) + v10 * fx;
      const v1 = v01 * (1 - fx) + v11 * fx;
      out[y * newW + x] = v0 * (1 - fy) + v1 * fy;
    }
  }

  return makeBlotData(out, newW, newH);
}
