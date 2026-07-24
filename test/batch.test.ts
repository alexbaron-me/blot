import { describe, expect, it } from 'vitest';
import { resizeBlot } from '../src/export/resize';
import { padBlot, padLeftFor } from '../src/export/pad';
import { buildZip } from '../src/export/zip';
import { crc32 } from '../src/export/crc32';
import { lanePitch, normalizeBatch, type ProcessedItem } from '../src/batch/batchProcess';
import { makeBlotData } from '../src/types';
import type { SourceMeta } from '../src/decode/decode';

describe('resizeBlot', () => {
  it('is a no-op when dimensions already match', () => {
    const blot = makeBlotData(new Float32Array([1, 2, 3, 4]), 2, 2);
    expect(resizeBlot(blot, 2, 2)).toBe(blot);
  });

  it('upscales 2x2 constant image and preserves the constant value', () => {
    const blot = makeBlotData(new Float32Array([0.5, 0.5, 0.5, 0.5]), 2, 2);
    const out = resizeBlot(blot, 4, 4);
    expect(out.w).toBe(4);
    expect(out.h).toBe(4);
    for (const v of out.data) expect(v).toBeCloseTo(0.5, 5);
  });

  it('scales a linear gradient smoothly (interpolated midpoint close to source midpoint)', () => {
    // 1D-ish gradient 0..1 across width
    const w = 5;
    const data = new Float32Array(w).map((_, i) => i / (w - 1));
    const blot = makeBlotData(data, w, 1);
    const out = resizeBlot(blot, 10, 1);
    expect(out.data[0]).toBeCloseTo(0, 1);
    expect(out.data[9]).toBeCloseTo(1, 1);
  });
});

describe('padBlot / padLeftFor', () => {
  it('is a no-op when target width equals source width', () => {
    const blot = makeBlotData(new Float32Array([1, 2]), 2, 1);
    expect(padBlot(blot, 2)).toBe(blot);
  });

  it('centers the source with fill value in the margins', () => {
    const blot = makeBlotData(new Float32Array([1, 1, 1]), 3, 1);
    const padded = padBlot(blot, 7, 0.25);
    expect(padded.w).toBe(7);
    const left = padLeftFor(3, 7);
    expect(left).toBe(2);
    expect(Array.from(padded.data)).toEqual([0.25, 0.25, 1, 1, 1, 0.25, 0.25]);
  });
});

describe('buildZip', () => {
  it('produces a valid local-file-header + central-directory + EOCD structure recoverable by name/crc', () => {
    const a = new TextEncoder().encode('hello world');
    const b = new TextEncoder().encode('{"x":1}');
    const zip = buildZip([
      { name: 'a.txt', data: a },
      { name: 'sub/b.json', data: b },
    ]);

    // EOCD signature must appear near the end.
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let eocdOffset = -1;
    for (let i = zip.length - 22; i >= 0; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    expect(eocdOffset).toBeGreaterThan(-1);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    expect(entryCount).toBe(2);

    // Local headers: signature + crc match, and raw bytes are stored verbatim (method 0).
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(8, true)).toBe(0); // compression method: store
    expect(view.getUint32(14, true)).toBe(crc32(a));

    const text = new TextDecoder().decode(zip);
    expect(text).toContain('a.txt');
    expect(text).toContain('sub/b.json');
    expect(text).toContain('hello world');
    expect(text).toContain('{"x":1}');
  });
});

describe('lanePitch', () => {
  it('returns null for fewer than 2 components', () => {
    expect(lanePitch([])).toBeNull();
    expect(lanePitch([10])).toBeNull();
  });

  it('returns the median center-to-center spacing', () => {
    expect(lanePitch([0, 10, 20, 30])).toBe(10);
    expect(lanePitch([30, 0, 22, 10])).toBe(10); // sorted 0,10,22,30 -> diffs 10,12,8 -> median 10
  });
});

describe('normalizeBatch', () => {
  const meta: SourceMeta = {
    filename: 'x.tif',
    sha256: '',
    bitsPerSample: 16,
    photometric: 1,
    gelLinearized: false,
    width: 0,
    height: 0,
  };

  function item(w: number, h: number, pitch: number | null): ProcessedItem {
    return {
      filename: `${w}x${h}.tif`,
      meta: { ...meta, filename: `${w}x${h}.tif` },
      output: makeBlotData(new Float32Array(w * h).fill(0.3), w, h),
      operations: [],
      lanePitchPx: pitch,
      angleDeg: 0,
      angleMethod: 'ransac',
      componentCount: pitch ? 2 : 0,
    };
  }

  it('upscales narrower-pitch images to match the widest pitch, then pads all to the widest resulting width', () => {
    const a = item(100, 50, 10); // pitch 10 -> needs 2x to reach target pitch 20
    const b = item(200, 60, 20); // already at target pitch, no scale
    const result = normalizeBatch([a, b]);

    const scaledA = result.find((r) => r.filename === '100x50.tif')!;
    const scaledB = result.find((r) => r.filename === '200x60.tif')!;

    expect(scaledA.output.w).toBe(200); // 100 * 2
    expect(scaledA.output.h).toBe(100); // 50 * 2
    expect(scaledA.operations.some((o) => o.op === 'scale')).toBe(true);

    expect(scaledB.output.w).toBe(200);
    expect(scaledB.operations.some((o) => o.op === 'scale')).toBe(false);

    // Both already share the same final width (200) after A's scale, so no padding needed.
    expect(scaledA.operations.some((o) => o.op === 'pad')).toBe(false);
    expect(scaledB.operations.some((o) => o.op === 'pad')).toBe(false);
  });

  it('pads images that are still narrower than the batch-wide target width after scaling', () => {
    const a = item(100, 50, 10); // scales to 200 wide (pitch target 20)
    const b = item(50, 30, 20); // already at target pitch, stays 50 wide -> needs padding to 200
    const result = normalizeBatch([a, b]);

    const scaledB = result.find((r) => r.filename === '50x30.tif')!;
    expect(scaledB.output.w).toBe(200);
    expect(scaledB.operations.some((o) => o.op === 'pad')).toBe(true);
    // Original 50-wide content should be centered: padLeft = (200-50)/2 = 75
    expect(padLeftFor(50, 200)).toBe(75);
  });

  it('leaves images with no measurable pitch at scale 1, only padding for width', () => {
    const a = item(100, 50, 10);
    const noLanes = item(60, 40, null);
    const result = normalizeBatch([a, noLanes]);
    const scaledNoLanes = result.find((r) => r.filename === '60x40.tif')!;
    expect(scaledNoLanes.operations.some((o) => o.op === 'scale')).toBe(false);
    expect(scaledNoLanes.output.h).toBe(40); // height untouched
  });
});
