import { describe, expect, it } from 'vitest';
import { connectedComponents } from '../src/analysis/ccl';
import { filterPassA } from '../src/analysis/speckFilter';

// 6x4 hand-built mask, two known components (a 2x2 block and a 3-pixel diagonal
// run only 8-connected, not 4-connected) plus background.
//   x: 0 1 2 3 4 5
// y0: . . . . . .
// y1: . 1 1 . . .
// y2: . 1 1 . . 2
// y3: . . . . 2 .
function buildMask(): { mask: Uint8Array; w: number; h: number } {
  const w = 6;
  const h = 4;
  const mask = new Uint8Array(w * h);
  const set = (x: number, y: number) => (mask[y * w + x] = 1);
  set(1, 1);
  set(2, 1);
  set(1, 2);
  set(2, 2);
  set(5, 2);
  set(4, 3);
  return { mask, w, h };
}

describe('connectedComponents', () => {
  it('finds the correct component count and areas on a hand-built mask', () => {
    const { mask, w, h } = buildMask();
    const intensity = new Float32Array(w * h).fill(1); // uniform, so centroid = geometric center
    const { components: comps } = connectedComponents(mask, w, h, intensity);

    expect(comps.length).toBe(2);
    const areas = comps.map((c) => c.area).sort((a, b) => a - b);
    expect(areas).toEqual([2, 4]);
  });

  it('is 8-connected: a diagonal pair merges into one component', () => {
    const { mask, w, h } = buildMask();
    const intensity = new Float32Array(w * h).fill(1);
    const { components: comps } = connectedComponents(mask, w, h, intensity);
    const diag = comps.find((c) => c.area === 2)!;
    expect(diag.bbox).toEqual({ x: 4, y: 2, w: 2, h: 2 });
  });

  it('labels array maps each foreground pixel to its component and background to -1', () => {
    const { mask, w, h } = buildMask();
    const intensity = new Float32Array(w * h).fill(1);
    const { components: comps, labels } = connectedComponents(mask, w, h, intensity);
    const blockLabel = comps.find((c) => c.area === 4)!.label;
    expect(labels[1 * w + 1]).toBe(blockLabel);
    expect(labels[2 * w + 2]).toBe(blockLabel);
    expect(labels[0 * w + 0]).toBe(-1); // background
  });

  it('computes intensity-weighted centroids, not plain geometric centroids', () => {
    const w = 3;
    const h = 1;
    const mask = new Uint8Array([1, 1, 1]);
    const intensity = new Float32Array([1, 1, 3]); // weighted toward x=2
    const { components: comps } = connectedComponents(mask, w, h, intensity);
    expect(comps.length).toBe(1);
    // Σv·x/Σv = (1*0 + 1*1 + 3*2)/5 = 1.4, vs geometric center 1.0
    expect(comps[0].cx).toBeCloseTo(1.4, 5);
  });
});

describe('filterPassA', () => {
  it('skips filtering entirely when fewer than 3 components (cannot estimate ref)', () => {
    const comps = [{ area: 100 }, { area: 1 }];
    expect(filterPassA(comps)).toEqual(comps);
  });

  it('drops specks below 15% of the median top-area reference', () => {
    const comps = [
      { area: 100 },
      { area: 95 },
      { area: 105 },
      { area: 90 },
      { area: 2 }, // speck, well under 15% of ~100
    ];
    const kept = filterPassA(comps);
    expect(kept.some((c) => c.area === 2)).toBe(false);
    expect(kept.length).toBe(4);
  });
});
