import type { BlotData } from '../types';
import { makeBlotData } from '../types';

/** Left offset padBlot will place the source at, for a given target width — kept in sync for operation logging. */
export function padLeftFor(srcW: number, targetW: number): number {
  return Math.floor((targetW - srcW) / 2);
}

/** Centers the image horizontally on a wider canvas, filling the margins with `fill`. Height is unchanged. */
export function padBlot(src: BlotData, targetW: number, fill = 0): BlotData {
  if (targetW === src.w) return src;
  const { w, h, data } = src;
  const left = padLeftFor(w, targetW);
  const out = new Float32Array(targetW * h).fill(fill);
  for (let y = 0; y < h; y++) {
    out.set(data.subarray(y * w, y * w + w), y * targetW + left);
  }
  return makeBlotData(out, targetW, h);
}
