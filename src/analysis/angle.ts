import type { Component } from './ccl';

export type Centroid = { x: number; y: number };

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Median height of the largest-area survivors, not all of them — pass A is
 * intentionally loose and still keeps noise specks alongside real bands, so
 * a plain median across every kept component skews toward speck height.
 */
export function estimateBandHeight(components: Array<{ area: number; bbox: { h: number } }>): number {
  if (components.length === 0) return 0;
  const top = [...components].sort((a, b) => b.area - a.area).slice(0, 5);
  return median(top.map((c) => c.bbox.h));
}

export type RansacResult = { angleDeg: number; inlierIdx: number[] };

/**
 * Band centroids are collinear by construction (single horizontal row of
 * lanes) — RANSAC through them is the literal statement of "align
 * indicators horizontally."
 */
export function ransacLine(
  centroids: Centroid[],
  inlierThreshold: number,
  iterations = 200,
): RansacResult | null {
  const n = centroids.length;
  if (n < 2) return null;

  let bestInliers: number[] = [];
  for (let iter = 0; iter < iterations; iter++) {
    const i = Math.floor(Math.random() * n);
    let j = Math.floor(Math.random() * n);
    if (j === i) j = (j + 1) % n;
    const p1 = centroids[i];
    const p2 = centroids[j];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const nx = -dy / len;
    const ny = dx / len;

    const inliers: number[] = [];
    for (let k = 0; k < n; k++) {
      const px = centroids[k].x - p1.x;
      const py = centroids[k].y - p1.y;
      const dist = Math.abs(px * nx + py * ny);
      if (dist < inlierThreshold) inliers.push(k);
    }
    if (inliers.length > bestInliers.length) bestInliers = inliers;
  }

  if (bestInliers.length < 2) return null;

  // Total-least-squares refit (orthogonal distance, not y=f(x)) — equivalent
  // to angleDeg = atan2(dy, dx) of the best-fit line's direction vector.
  let mx = 0;
  let my = 0;
  for (const idx of bestInliers) {
    mx += centroids[idx].x;
    my += centroids[idx].y;
  }
  mx /= bestInliers.length;
  my /= bestInliers.length;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const idx of bestInliers) {
    const dx = centroids[idx].x - mx;
    const dy = centroids[idx].y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const angleDeg = (theta * 180) / Math.PI;

  return { angleDeg, inlierIdx: bestInliers };
}

/** Nearest-neighbour rotation of a binary mask around its centre — scoring only, never export. */
export function rotateMaskNearest(mask: Uint8Array, w: number, h: number, angleDeg: number): Uint8Array {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = Math.round(cx + dx * cos + dy * sin);
      const sy = Math.round(cy - dx * sin + dy * cos);
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
        out[y * w + x] = mask[sy * w + sx];
      }
    }
  }
  return out;
}

function variance(values: Float64Array): number {
  const n = values.length;
  if (n === 0) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += values[i];
  mean /= n;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    v += d * d;
  }
  return v / n;
}

function projectionProfileScore(mask: Uint8Array, w: number, h: number, angleDeg: number): number {
  const rotated = rotateMaskNearest(mask, w, h, angleDeg);
  const profile = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) sum += rotated[y * w + x];
    profile[y] = sum;
  }
  return variance(profile);
}

function searchRange(
  mask: Uint8Array,
  w: number,
  h: number,
  lo: number,
  hi: number,
  step: number,
): number {
  let best = lo;
  let bestScore = -Infinity;
  for (let a = lo; a <= hi + 1e-9; a += step) {
    const score = projectionProfileScore(mask, w, h, -a);
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  return best;
}

/** RANSAC lands close; the profile search nails it. Narrow ±2° window at 0.05° steps. */
export function refineAngleByProjection(mask: Uint8Array, w: number, h: number, angleDeg: number): number {
  return searchRange(mask, w, h, angleDeg - 2, angleDeg + 2, 0.05);
}

/** Fallback when RANSAC is unreliable: coarse 1° sweep over ±15°, then 0.05° refine. */
export function projectionProfileFallback(mask: Uint8Array, w: number, h: number): number {
  const coarse = searchRange(mask, w, h, -15, 15, 1);
  return searchRange(mask, w, h, coarse - 1, coarse + 1, 0.05);
}

export type AngleResult = { angleDeg: number; method: 'ransac' | 'profile-fallback' };

/**
 * Primary: RANSAC through band centroids, refined by projection profile.
 * Fallback: pure projection-profile search over ±15° when RANSAC can't
 * commit (too few inliers, or inlier ratio too low to trust the fit).
 */
export function detectAngle(components: Component[], mask: Uint8Array, w: number, h: number): AngleResult {
  const bandHeight = estimateBandHeight(components);
  const inlierThreshold = bandHeight > 0 ? bandHeight / 2 : 5;
  const centroids: Centroid[] = components.map((c) => ({ x: c.cx, y: c.cy }));

  const ransac = ransacLine(centroids, inlierThreshold);
  const inlierRatio = ransac ? ransac.inlierIdx.length / centroids.length : 0;

  // A handful of non-band artifacts (dust, scratches) can be collinear among
  // themselves and fool RANSAC into a confident but wrong fit. The ±15° bound
  // is a hard global constraint — scanner misalignment is never worse than
  // that, and accepting anything wider invites exactly this failure mode.
  const ransacUsable =
    ransac && ransac.inlierIdx.length >= 3 && inlierRatio >= 0.6 && Math.abs(ransac.angleDeg) <= 15;

  // Internally this is all "detected skew" convention (rotateMaskNearest(mask, -a)
  // is what's scored for candidate a). Negate once here so the returned angleDeg
  // is directly usable as warpRotate's parameter — matching rotateAnalysisNearest's
  // convention, which is what deriveCrop and the export/preview warp both expect.
  if (ransacUsable) {
    return { angleDeg: -refineAngleByProjection(mask, w, h, ransac!.angleDeg), method: 'ransac' };
  }
  return { angleDeg: -projectionProfileFallback(mask, w, h), method: 'profile-fallback' };
}
