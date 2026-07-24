import { describe, expect, it } from 'vitest';
import { toPreview } from '../src/preview/preview';
import { makeBlotData } from '../src/types';

describe('toPreview', () => {
  it('stretches a low-range imager-style signal to fill 0-255', () => {
    // 5% of full range used, like real imager data — naive linear map looks black.
    const w = 10;
    const h = 10;
    const data = new Float32Array(w * h);
    for (let i = 0; i < data.length; i++) data[i] = 0.02 + (i / data.length) * 0.03; // 0.02..0.05
    const blot = makeBlotData(data, w, h);

    const preview = toPreview(blot);

    let min = 255;
    let max = 0;
    for (let i = 0; i < data.length; i++) {
      const v = preview.data[i * 4];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeLessThan(10);
    expect(max).toBeGreaterThan(245);
  });

  it('clips outlier percentiles instead of letting them dominate the scale', () => {
    // 990 background pixels spread over 0.1..0.2, plus a 1% hot outlier cluster
    // at 1.0. A naive min/max scale would crush the whole background near zero.
    const n = 1000;
    const data = new Float32Array(n);
    for (let i = 0; i < 990; i++) data[i] = 0.1 + (i / 990) * 0.1;
    for (let i = 990; i < 1000; i++) data[i] = 1.0;
    const blot = makeBlotData(data, n, 1);

    const preview = toPreview(blot, 0.001, 0.98);

    // midpoint of the background gradient should land well off zero
    const mid = preview.data[4 * 495];
    expect(mid).toBeGreaterThan(100);
  });

  it('produces flat mid-gray for a perfectly uniform image, no NaNs', () => {
    const w = 4;
    const h = 4;
    const data = new Float32Array(w * h).fill(0.3);
    const blot = makeBlotData(data, w, h);

    const preview = toPreview(blot);

    for (let i = 0; i < w * h; i++) {
      expect(preview.data[i * 4]).toBe(128);
      expect(preview.data[i * 4 + 3]).toBe(255);
    }
  });

  it('writes alpha=255 everywhere and matches source dimensions', () => {
    const w = 3;
    const h = 2;
    const data = new Float32Array(w * h).map((_, i) => i / (w * h));
    const blot = makeBlotData(data, w, h);

    const preview = toPreview(blot);

    expect(preview.width).toBe(w);
    expect(preview.height).toBe(h);
    expect(preview.data.length).toBe(w * h * 4);
    for (let i = 0; i < w * h; i++) expect(preview.data[i * 4 + 3]).toBe(255);
  });
});
