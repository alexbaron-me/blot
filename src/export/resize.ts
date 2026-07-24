import type { BlotData } from '../types';
import { makeBlotData } from '../types';

/** Bilinear uniform resize. Used only by batch lane-pitch normalization, never single-image export. */
export function resizeBlot(src: BlotData, newW: number, newH: number): BlotData {
  if (newW === src.w && newH === src.h) return src;
  const { w, h, data } = src;
  const out = new Float32Array(newW * newH);
  const scaleX = w / newW;
  const scaleY = h / newH;

  for (let y = 0; y < newH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
    const y1 = Math.min(h - 1, y0 + 1);
    const fy = Math.min(1, Math.max(0, sy - y0));
    for (let x = 0; x < newW; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
      const x1 = Math.min(w - 1, x0 + 1);
      const fx = Math.min(1, Math.max(0, sx - x0));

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
