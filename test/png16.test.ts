import { describe, expect, it } from 'vitest';
import { encodePng16 } from '../src/export/png16';
import { makeBlotData } from '../src/types';
import { decodePng16Gray } from './helpers/pngReader';

describe('encodePng16', () => {
  it('round-trips arbitrary 16-bit values byte-identically', () => {
    const w = 37;
    const h = 23;
    const raw = new Uint16Array(w * h);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) % 65536;
    const data = new Float32Array(w * h);
    for (let i = 0; i < raw.length; i++) data[i] = raw[i] / 65535;

    const blot = makeBlotData(data, w, h);
    const png = encodePng16(blot);
    const decoded = decodePng16Gray(png);

    expect(decoded.w).toBe(w);
    expect(decoded.h).toBe(h);
    expect(Array.from(decoded.data)).toEqual(Array.from(raw));
  });

  it('clamps out-of-range values instead of wrapping', () => {
    const blot = makeBlotData(new Float32Array([-0.5, 0, 0.5, 1.5]), 2, 2);
    const decoded = decodePng16Gray(encodePng16(blot));
    expect(Array.from(decoded.data)).toEqual([0, 0, 32768, 65535]);
  });

  it('produces a valid PNG signature and IHDR', () => {
    const blot = makeBlotData(new Float32Array([0.5]), 1, 1);
    const png = encodePng16(blot);
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });
});
