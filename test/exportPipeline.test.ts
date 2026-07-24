import { describe, expect, it } from 'vitest';
import { runExportPipeline } from '../src/export/pipeline';
import { cropBlot } from '../src/export/crop';
import { encodePng16 } from '../src/export/png16';
import { makeBlotData } from '../src/types';
import { decodePng16Gray } from './helpers/pngReader';

describe('runExportPipeline', () => {
  it('is a true no-op for invert=false, angle=0, crop=full frame (identity)', () => {
    const w = 12;
    const h = 8;
    const data = new Float32Array(w * h).map((_, i) => (i % 17) / 65535);
    const blot = makeBlotData(data, w, h);

    const { output, operations } = runExportPipeline(blot, false, 0, { x: 0, y: 0, w, h });

    expect(operations).toEqual([]);
    expect(output.data).toEqual(blot.data);
    expect(output.w).toBe(w);
    expect(output.h).toBe(h);
  });

  it('records only the operations that actually ran', () => {
    const w = 10;
    const h = 10;
    const blot = makeBlotData(new Float32Array(w * h).fill(0.5), w, h);

    const { operations: opsInvertOnly } = runExportPipeline(blot, true, 0, { x: 0, y: 0, w, h });
    expect(opsInvertOnly).toEqual([{ op: 'invert' }]);

    const { operations: opsAngleSkipped } = runExportPipeline(blot, false, 0.01, { x: 0, y: 0, w, h });
    expect(opsAngleSkipped).toEqual([]); // below the 0.02deg warp skip threshold

    const { operations: opsCropOnly } = runExportPipeline(blot, false, 0, { x: 1, y: 1, w: 5, h: 5 });
    expect(opsCropOnly).toEqual([{ op: 'crop', x: 1, y: 1, w: 5, h: 5 }]);
  });

  it('applies invert -> warp -> crop in that order', () => {
    const w = 20;
    const h = 20;
    const blot = makeBlotData(new Float32Array(w * h).fill(0.3), w, h);
    const { operations } = runExportPipeline(blot, true, 5, { x: 2, y: 2, w: 10, h: 10 });
    expect(operations.map((o) => o.op)).toEqual(['invert', 'rotate', 'crop']);
  });
});

describe('cropBlot', () => {
  it('is a pure lossless subset', () => {
    const w = 5;
    const h = 4;
    const data = new Float32Array(w * h).map((_, i) => i);
    const blot = makeBlotData(data, w, h);
    const cropped = cropBlot(blot, { x: 1, y: 1, w: 3, h: 2 });
    expect(cropped.w).toBe(3);
    expect(cropped.h).toBe(2);
    // row 1 starts at index 1*5=5, cols 1..3 -> [6,7,8]; row 2 -> [11,12,13]
    expect(Array.from(cropped.data)).toEqual([6, 7, 8, 11, 12, 13]);
  });
});

describe('full-pipeline identity: decode -> export -> PNG-16 -> decode byte-identical', () => {
  it('recovers the exact original 16-bit samples through the whole export path', () => {
    const w = 16;
    const h = 16;
    const rawSamples = new Uint16Array(w * h);
    for (let i = 0; i < rawSamples.length; i++) rawSamples[i] = (i * 4099) % 65536;
    // This mirrors decode.ts's normalization: Float32 over the full type range.
    const decoded = new Float32Array(w * h);
    for (let i = 0; i < rawSamples.length; i++) decoded[i] = rawSamples[i] / 65535;
    const blot = makeBlotData(decoded, w, h);

    const { output, operations } = runExportPipeline(blot, false, 0, { x: 0, y: 0, w, h });
    expect(operations).toEqual([]); // no analysis-branch operation leaked in

    const png = encodePng16(output);
    const roundTripped = decodePng16Gray(png);

    expect(Array.from(roundTripped.data)).toEqual(Array.from(rawSamples));
  });
});
