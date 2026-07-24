import { describe, expect, it } from 'vitest';
import { ransacLine, refineAngleByProjection, type Centroid } from '../src/analysis/angle';

function makeCollinearCentroids(angleDeg: number, count: number, spacing = 40): Centroid[] {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const pts: Centroid[] = [];
  for (let i = 0; i < count; i++) {
    const t = i * spacing;
    pts.push({ x: 100 + t * cos, y: 150 + t * sin });
  }
  return pts;
}

describe('ransacLine', () => {
  it('recovers a known angle from centroids with 30% outliers within 0.1deg', () => {
    const knownAngle = 3.7;
    const inliers = makeCollinearCentroids(knownAngle, 14);
    const outliers: Centroid[] = [
      { x: 50, y: 400 },
      { x: 300, y: 20 },
      { x: 480, y: 470 },
      { x: 10, y: 10 },
      { x: 250, y: 380 },
      { x: 400, y: 30 },
    ];
    const centroids = [...inliers, ...outliers]; // 6/20 = 30% outliers

    const result = ransacLine(centroids, 5, 500);

    expect(result).not.toBeNull();
    expect(Math.abs(result!.angleDeg - knownAngle)).toBeLessThan(0.1);
  });

  it('returns null when fewer than 2 centroids are given', () => {
    expect(ransacLine([{ x: 0, y: 0 }], 5)).toBeNull();
    expect(ransacLine([], 5)).toBeNull();
  });
});

describe('refineAngleByProjection', () => {
  it('recovers a known rotation angle on a synthetic banded mask within 0.05deg', () => {
    // Build a mask that is a horizontal-row-of-bands pattern rotated by a known angle.
    const w = 200;
    const h = 200;
    const knownAngle = 2.3;
    const rad = (knownAngle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const mask = new Uint8Array(w * h);
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;

    // Five bands spaced along local x, each a small rect, un-rotated local frame.
    const bandCenters = [-80, -40, 0, 40, 80];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        // forward-rotate the point by knownAngle to place it in the un-rotated pattern frame
        const lx = dx * cos + dy * sin;
        const ly = -dx * sin + dy * cos;
        if (Math.abs(ly) < 8 && bandCenters.some((bc) => Math.abs(lx - bc) < 12)) {
          mask[y * w + x] = 1;
        }
      }
    }

    const refined = refineAngleByProjection(mask, w, h, knownAngle + 1); // start near, not exact
    expect(Math.abs(refined - knownAngle)).toBeLessThan(0.05);
  });
});
