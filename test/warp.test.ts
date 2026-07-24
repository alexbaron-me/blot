import { describe, expect, it } from 'vitest';
import { warpRotate } from '../src/export/warp';
import { makeBlotData } from '../src/types';

describe('warpRotate', () => {
  it('skips entirely for angles under 0.02deg, returning the same object', () => {
    const data = new Float32Array([1, 2, 3, 4]);
    const blot = makeBlotData(data, 2, 2);
    expect(warpRotate(blot, 0)).toBe(blot);
    expect(warpRotate(blot, 0.01)).toBe(blot);
  });

  it('expands the canvas for a non-trivial rotation', () => {
    const w = 20;
    const h = 10;
    const data = new Float32Array(w * h).fill(0.5);
    const blot = makeBlotData(data, w, h);
    const out = warpRotate(blot, 15);
    expect(out.w).toBeGreaterThan(w);
    expect(out.h).toBeGreaterThan(h);
  });

  it('does not overshoot the source value range (no ringing)', () => {
    const w = 30;
    const h = 30;
    const data = new Float32Array(w * h);
    // sharp step edge, like a band boundary
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = x < 15 ? 0 : 1;
    const blot = makeBlotData(data, w, h);
    const out = warpRotate(blot, 7);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < out.data.length; i++) {
      if (out.data[i] < min) min = out.data[i];
      if (out.data[i] > max) max = out.data[i];
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThanOrEqual(1);
  });

  it('is approximately reversible for a small angle round trip (rotate then rotate back)', () => {
    const w = 40;
    const h = 40;
    const data = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = (x + y) / (w + h);
    const blot = makeBlotData(data, w, h);
    const rotated = warpRotate(blot, 10);
    const back = warpRotate(rotated, -10);

    // sample centre region, away from edges introduced by the expanded canvas
    const ocx = Math.floor(back.w / 2);
    const ocy = Math.floor(back.h / 2);
    const scx = Math.floor(w / 2);
    const scy = Math.floor(h / 2);
    const orig = data[scy * w + scx];
    const roundTripped = back.data[ocy * back.w + ocx];
    expect(Math.abs(orig - roundTripped)).toBeLessThan(0.05);
  });
});
