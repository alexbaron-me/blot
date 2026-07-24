import type { Rect } from '../types';

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Loose pass to protect angle detection — RANSAC is already outlier-robust,
 * so this only needs to keep obvious noise out. Self-scaling on typical band
 * area rather than a hardcoded pixel count, since that depends on scan
 * resolution.
 */
export function filterPassA<T extends { area: number }>(comps: T[]): T[] {
  if (comps.length < 3) return comps; // ref cannot be estimated from noise
  const areas = comps.map((c) => c.area).sort((a, b) => b - a);
  const ref = median(areas.slice(0, 12));
  return comps.filter((c) => c.area > 0.15 * ref);
}

/**
 * Strict pass, run after morphological close on the deskewed mask. Stricter
 * than pass A because the final crop is a *union* of surviving bboxes — one
 * dust mote in a corner expands the crop to the whole frame. Area alone
 * isn't enough either: catches elongated scratches via aspect + fill shape
 * filters that a round/blobby real band wouldn't fail.
 */
export function filterPassB<T extends { area: number; bbox: Rect }>(comps: T[]): T[] {
  if (comps.length === 0) return comps;
  const areas = comps.map((c) => c.area).sort((a, b) => b - a);
  const ref = median(areas.slice(0, 12));
  return comps.filter((c) => {
    if (c.area <= 0.4 * ref) return false;
    if (!(c.bbox.w / c.bbox.h > 1)) return false;
    if (!(c.area / (c.bbox.w * c.bbox.h) > 0.4)) return false;
    return true;
  });
}
