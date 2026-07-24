import { describe, expect, it } from 'vitest';
import { filterPassB } from '../src/analysis/speckFilter';
import { unionBbox, padAndClamp } from '../src/analysis/bbox';

describe('filterPassB', () => {
  it('keeps blobby high-fill components and drops small, low-fill, or thin ones', () => {
    const comps = [
      { area: 200, bbox: { x: 0, y: 0, w: 20, h: 10 } }, // fill=1.0, aspect=2 — real band
      { area: 190, bbox: { x: 30, y: 0, w: 19, h: 10 } }, // similar — real band
      { area: 3, bbox: { x: 60, y: 0, w: 2, h: 2 } }, // speck, tiny area
      { area: 100, bbox: { x: 70, y: 0, w: 10, h: 40 } }, // aspect < 1 — scratch, not band-shaped
      { area: 20, bbox: { x: 90, y: 0, w: 20, h: 10 } }, // area ok but fill = 20/200 = 0.1, low fill
    ];
    const kept = filterPassB(comps);
    expect(kept.length).toBe(2);
    expect(kept.every((c) => c.area >= 190)).toBe(true);
  });

  it('is a no-op on an empty list', () => {
    expect(filterPassB([])).toEqual([]);
  });
});

describe('unionBbox / padAndClamp', () => {
  it('unions multiple bboxes into their bounding rect', () => {
    const comps = [{ bbox: { x: 10, y: 10, w: 20, h: 5 } }, { bbox: { x: 50, y: 12, w: 10, h: 8 } }];
    const union = unionBbox(comps);
    expect(union).toEqual({ x: 10, y: 10, w: 50, h: 10 });
  });

  it('returns null for an empty list', () => {
    expect(unionBbox([])).toBeNull();
  });

  it('pads by a fraction of the larger dimension and clamps to canvas bounds', () => {
    const rect = { x: 5, y: 5, w: 100, h: 20 }; // larger dim = 100, 5% pad = 5
    const padded = padAndClamp(rect, 0.05, 1000, 1000);
    expect(padded).toEqual({ x: 0, y: 0, w: 110, h: 30 });
  });

  it('clamps padding that would push past the canvas edge', () => {
    const rect = { x: 0, y: 0, w: 100, h: 20 };
    const padded = padAndClamp(rect, 0.05, 100, 20); // exactly canvas-sized already
    expect(padded.x).toBe(0);
    expect(padded.y).toBe(0);
    expect(padded.w).toBeLessThanOrEqual(100);
    expect(padded.h).toBeLessThanOrEqual(20);
  });
});
