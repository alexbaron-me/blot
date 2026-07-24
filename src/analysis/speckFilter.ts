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
