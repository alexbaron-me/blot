import { describe, expect, it } from 'vitest';
import { decodeTiff } from '../src/decode/decode';
import { buildTiff } from './helpers/tiff';

// Fixtures below stand in for one file per imager family named in SPEC.md,
// since no real ChemiDoc/LI-COR/Typhoon captures are available in this repo.
// Each exercises the tag combination that family actually emits.

describe('decodeTiff', () => {
  it('decodes a ChemiDoc-style 16-bit MinIsBlack TIFF', async () => {
    const width = 4;
    const height = 4;
    const pixels = [
      0, 0, 0, 0, //
      0, 65535, 32768, 0, //
      0, 32768, 65535, 0, //
      0, 0, 0, 0,
    ];
    const buf = buildTiff({ width, height, bitsPerSample: 16, photometric: 1, pixels });

    const result = await decodeTiff(buf, 'chemidoc.tif');

    expect(result.meta.bitsPerSample).toBe(16);
    expect(result.meta.photometric).toBe(1);
    expect(result.meta.gelLinearized).toBe(false);
    expect(result.meta.width).toBe(width);
    expect(result.meta.height).toBe(height);
    expect(result.blot.data.length).toBe(width * height);
    expect(result.blot.data[5]).toBeCloseTo(1, 6);
    expect(result.blot.data[6]).toBeCloseTo(32768 / 65535, 6);
    expect(result.blot.data[0]).toBeCloseTo(0, 6);
  });

  it('decodes a LI-COR-style 16-bit MinIsWhite TIFF and preserves photometric for invert default', async () => {
    const width = 2;
    const height = 2;
    const pixels = [65535, 0, 0, 65535];
    const buf = buildTiff({ width, height, bitsPerSample: 16, photometric: 0, pixels });

    const result = await decodeTiff(buf, 'licor.tif');

    expect(result.meta.photometric).toBe(0);
    expect(result.meta.gelLinearized).toBe(false);
    expect(result.blot.data[0]).toBeCloseTo(1, 6);
    expect(result.blot.data[1]).toBeCloseTo(0, 6);
  });

  it('linearizes Typhoon/Amersham .gel sqrt-encoded data via tags 33445/33446', async () => {
    const width = 2;
    const height = 2;
    const scale = 4; // MD_ScalePixel
    // Store data as sqrt(intensity): raw/65535 = sqrt(linear/scale)
    const linearTargets = [0, 1, 2, 4]; // arbitrary linear intensities within [0, scale]
    const pixels = linearTargets.map((lin) => Math.round(Math.sqrt(lin / scale) * 65535));
    const buf = buildTiff({
      width,
      height,
      bitsPerSample: 16,
      photometric: 1,
      pixels,
      extraTags: [
        { tag: 33445, value: { type: 2, text: 'MD_FileTag' } },
        { tag: 33446, value: { type: 5, values: [[scale, 1]] } },
      ],
    });

    const result = await decodeTiff(buf, 'typhoon.gel.tif');

    expect(result.meta.gelLinearized).toBe(true);
    for (let i = 0; i < linearTargets.length; i++) {
      expect(result.blot.data[i]).toBeCloseTo(linearTargets[i], 2);
    }
  });

  it('decodes an 8-bit TIFF', async () => {
    const width = 2;
    const height = 2;
    const pixels = [0, 255, 128, 64];
    const buf = buildTiff({ width, height, bitsPerSample: 8, photometric: 1, pixels });

    const result = await decodeTiff(buf, 'generic8bit.tif');

    expect(result.meta.bitsPerSample).toBe(8);
    expect(result.blot.data[1]).toBeCloseTo(1, 6);
    expect(result.blot.data[2]).toBeCloseTo(128 / 255, 6);
  });

  it('rejects unsupported BitsPerSample with a clear error', async () => {
    const buf = buildTiff({
      width: 2,
      height: 2,
      bitsPerSample: 8,
      bitsPerSampleTag: 12,
      photometric: 1,
      pixels: [0, 1, 2, 3],
    });
    await expect(decodeTiff(buf, 'weird.tif')).rejects.toThrow(/BitsPerSample/);
  });

  it('computes stable sha256 for identical bytes', async () => {
    const buf = buildTiff({ width: 1, height: 1, bitsPerSample: 8, photometric: 1, pixels: [42] });
    const a = await decodeTiff(buf.slice(0), 'a.tif');
    const b = await decodeTiff(buf.slice(0), 'b.tif');
    expect(a.meta.sha256).toBe(b.meta.sha256);
    expect(a.meta.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
