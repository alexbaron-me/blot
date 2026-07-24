import { describe, expect, it } from 'vitest';
import { dilate, erode, morphClose } from '../src/analysis/morphology';
import { connectedComponents } from '../src/analysis/ccl';

function fromRows(rows: string[]): { mask: Uint8Array; w: number; h: number } {
  const h = rows.length;
  const w = rows[0].length;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = rows[y][x] === '1' ? 1 : 0;
  return { mask, w, h };
}

describe('morphology', () => {
  it('dilate grows foreground by the kernel radius', () => {
    const { mask, w, h } = fromRows(['00000', '00100', '00000']);
    const out = dilate(mask, w, h, 3, 3);
    // 3x3 kernel centered on (2,1) covers x in [1,3], y in [0,2]
    expect(out[0 * w + 1]).toBe(1);
    expect(out[0 * w + 3]).toBe(1);
    expect(out[1 * w + 0]).toBe(0); // outside kernel radius
  });

  it('erode shrinks foreground; isolated single pixel disappears under a 3x3 kernel', () => {
    const { mask, w, h } = fromRows(['00000', '00100', '00000']);
    const out = erode(mask, w, h, 3, 3);
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('close bridges a horizontal gap between two blobs using a wide kernel', () => {
    // two blobs with margin on all sides (so the kernel never touches the image
    // border, which would otherwise erode everything back to zero) separated by
    // a 3px gap smaller than the kernel width.
    const w = 30;
    const h = 6;
    const mask = new Uint8Array(w * h);
    const set = (x: number, y: number) => (mask[y * w + x] = 1);
    for (let y = 2; y <= 3; y++) {
      for (let x = 10; x <= 11; x++) set(x, y); // blob 1
      for (let x = 15; x <= 16; x++) set(x, y); // blob 2, gap = cols 12-14
    }
    const closed = morphClose(mask, w, h, 9, 3);
    const { components } = connectedComponents(closed, w, h, new Float32Array(w * h).fill(1));
    expect(components.length).toBe(1); // merged into one
  });

  it('close does not bridge blobs far outside the kernel width', () => {
    const w = 30;
    const h = 6;
    const mask = new Uint8Array(w * h);
    const set = (x: number, y: number) => (mask[y * w + x] = 1);
    for (let y = 2; y <= 3; y++) {
      set(3, y);
      set(26, y);
    }
    const closed = morphClose(mask, w, h, 3, 3);
    const { components } = connectedComponents(closed, w, h, new Float32Array(w * h).fill(1));
    expect(components.length).toBe(2); // stays separate
  });
});
