import { describe, expect, it } from 'vitest';
import { HIST_BINS, otsuThresholdBin, triangleThresholdBin } from '../src/analysis/threshold';

describe('threshold', () => {
  it('Triangle sits higher than Otsu on a blot-like skewed histogram (98% background, 2% band)', () => {
    const hist = new Uint32Array(HIST_BINS);
    // Huge background peak near the low end.
    for (let b = 0; b < 50; b++) hist[b] = 10000 - b * 100;
    // Small, weak, long tail representing the band signal.
    for (let b = 700; b < 900; b++) hist[b] = 20;

    const triangleBin = triangleThresholdBin(hist);
    const otsuBin = otsuThresholdBin(hist);

    expect(triangleBin).toBeGreaterThan(otsuBin);
  });

  it('Triangle handles a peak near the high end (tail toward low values) symmetrically', () => {
    const hist = new Uint32Array(HIST_BINS);
    for (let b = HIST_BINS - 50; b < HIST_BINS; b++) hist[b] = 10000 - (HIST_BINS - b) * 100;
    for (let b = 100; b < 300; b++) hist[b] = 20;

    const bin = triangleThresholdBin(hist);
    expect(bin).toBeGreaterThan(0);
    expect(bin).toBeLessThan(HIST_BINS - 50);
  });

  it('returns a stable bin on a degenerate all-zero histogram', () => {
    const hist = new Uint32Array(HIST_BINS);
    expect(() => triangleThresholdBin(hist)).not.toThrow();
    expect(() => otsuThresholdBin(hist)).not.toThrow();
  });
});
