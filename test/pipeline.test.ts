import { describe, expect, it } from 'vitest';
import { makeBlotData } from '../src/types';
import { analyzePassA } from '../src/analysis/analyze';
import { detectAngle, estimateBandHeight } from '../src/analysis/angle';
import { deriveCrop } from '../src/analysis/deriveCrop';

/**
 * Paints a horizontal row of 5 bands, then rotates the whole pattern by
 * `angleDeg` (forward-rotate each output pixel back into the un-rotated
 * pattern's local frame — same technique as the angle-detection tests).
 * angleDeg = 0 gives the un-rotated reference pattern used to compute the
 * expected ground-truth crop.
 */
function paintBandRow(w: number, h: number, angleDeg: number): Float32Array {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const data = new Float32Array(w * h).fill(0.05); // dim background
  const bandCenters = [-120, -60, 0, 60, 120];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (Math.abs(ly) < 15 && bandCenters.some((bc) => Math.abs(lx - bc) < 22)) {
        data[y * w + x] = 0.8; // bright band
      }
    }
  }
  return data;
}

describe('full pipeline: passA -> angle -> deriveCrop', () => {
  it('recovers a known rotation angle within 0.05deg and matches the un-rotated reference crop within a couple px', () => {
    const w = 500;
    const h = 500;
    const knownAngle = 4.0;
    const photometric = 1; // bands already bright, no orient flip

    // Ground truth: same pattern, unrotated. angleDeg=0 skips rotation in
    // deriveCrop entirely, so this crop is in the original w x h frame.
    const refBlot = makeBlotData(paintBandRow(w, h, 0), w, h);
    const refPassA = analyzePassA(refBlot, photometric);
    const refBandHeight = estimateBandHeight(refPassA.keptComponents);
    const refResult = deriveCrop(refBlot, photometric, 0, refBandHeight);

    // Skewed input, as if scanned crooked.
    const blot = makeBlotData(paintBandRow(w, h, knownAngle), w, h);
    const passA = analyzePassA(blot, photometric);
    const angle = detectAngle(passA.keptComponents, passA.mask, passA.w, passA.h);

    // angleDeg is returned in "ready for warpRotate" convention, i.e. the
    // correction to apply — which is the negative of the skew that was baked
    // into the synthetic pattern above.
    expect(Math.abs(angle.angleDeg - -knownAngle)).toBeLessThan(0.05);

    const bandHeight = estimateBandHeight(passA.keptComponents);
    const result = deriveCrop(blot, photometric, angle.angleDeg, bandHeight);

    // deriveCrop deskews into an expanded canvas centered the same way the
    // export warp would, so the recovered crop should equal the reference
    // crop shifted by the canvas-expansion offset.
    const offsetX = (result.rotatedW - w) / 2;
    const offsetY = (result.rotatedH - h) / 2;

    expect(Math.abs(result.crop.x - (refResult.crop.x + offsetX))).toBeLessThanOrEqual(2);
    expect(Math.abs(result.crop.y - (refResult.crop.y + offsetY))).toBeLessThanOrEqual(2);
    expect(Math.abs(result.crop.w - refResult.crop.w)).toBeLessThanOrEqual(2);
    expect(Math.abs(result.crop.h - refResult.crop.h)).toBeLessThanOrEqual(2);
  });
});
