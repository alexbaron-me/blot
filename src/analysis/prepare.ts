import type { AnalysisBuf } from '../types';

/**
 * Analysis always assumes bands are bright (high value). PhotometricInterpretation
 * 0 (MinIsWhite) stores the physical scene inverted relative to that assumption, so
 * flip. 1 (MinIsBlack) already has bright-for-signal semantics; no flip.
 */
export function orient(buf: AnalysisBuf, photometric: number): AnalysisBuf {
  if (photometric !== 0) return buf;
  const data = new Float32Array(buf.data.length);
  for (let i = 0; i < data.length; i++) data[i] = 1 - buf.data[i];
  return { data, w: buf.w, h: buf.h } as AnalysisBuf;
}

/** 3x3 median filter, edge-clamped. Kills hot pixels before they can seed components. */
export function medianBlur3x3(buf: AnalysisBuf): AnalysisBuf {
  const { data, w, h } = buf;
  const out = new Float32Array(data.length);
  const window = new Float32Array(9);

  const clampX = (x: number) => (x < 0 ? 0 : x >= w ? w - 1 : x);
  const clampY = (y: number) => (y < 0 ? 0 : y >= h ? h - 1 : y);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const sy = clampY(y + dy);
        for (let dx = -1; dx <= 1; dx++) {
          const sx = clampX(x + dx);
          window[k++] = data[sy * w + sx];
        }
      }
      window.sort();
      out[y * w + x] = window[4];
    }
  }

  return { data: out, w, h } as AnalysisBuf;
}
