import type { BlotData, Rect } from '../types';
import { makeBlotData } from '../types';

/** Pure subsetting. Lossless. Rect is rounded to integer pixel bounds and clamped to source. */
export function cropBlot(src: BlotData, rect: Rect): BlotData {
  const x0 = Math.max(0, Math.min(Math.round(rect.x), src.w));
  const y0 = Math.max(0, Math.min(Math.round(rect.y), src.h));
  const w = Math.max(0, Math.min(Math.round(rect.w), src.w - x0));
  const h = Math.max(0, Math.min(Math.round(rect.h), src.h - y0));

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const srcRow = (y0 + y) * src.w + x0;
    out.set(src.data.subarray(srcRow, srcRow + w), y * w);
  }
  return makeBlotData(out, w, h);
}
