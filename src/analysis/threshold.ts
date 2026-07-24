export const HIST_BINS = 1024;

export type Histogram = { hist: Uint32Array; min: number; max: number };

/** 65536-bin histograms are sparse and spiky; 1024 keeps methods off noise bins. */
export function buildHistogram(data: Float32Array): Histogram {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const hist = new Uint32Array(HIST_BINS);
  const range = max - min;
  if (range > 0) {
    for (let i = 0; i < data.length; i++) {
      let bin = Math.floor(((data[i] - min) / range) * HIST_BINS);
      if (bin >= HIST_BINS) bin = HIST_BINS - 1;
      if (bin < 0) bin = 0;
      hist[bin]++;
    }
  }
  return { hist, min, max };
}

/** 5-tap moving average, edge-clamped. */
export function smooth5tap(hist: Uint32Array): Float64Array {
  const n = hist.length;
  const out = new Float64Array(n);
  const at = (i: number) => hist[i < 0 ? 0 : i >= n ? n - 1 : i];
  for (let i = 0; i < n; i++) {
    out[i] = (at(i - 2) + at(i - 1) + at(i) + at(i + 1) + at(i + 2)) / 5;
  }
  return out;
}

export function binToValue(bin: number, min: number, max: number): number {
  return min + ((bin + 0.5) / HIST_BINS) * (max - min);
}

/**
 * Rosin/Triangle: line from the histogram peak to the far end of its tail;
 * threshold is the bin of maximum perpendicular distance from that line.
 * Built for one dominant peak with a weak long tail — the blot case (~98%
 * background, ~2% band). Otsu gets dragged toward the background peak by
 * class imbalance and sets the threshold too low.
 */
export function triangleThresholdBin(hist: ArrayLike<number>): number {
  const n = hist.length;
  let peakBin = 0;
  for (let i = 1; i < n; i++) if (hist[i] > hist[peakBin]) peakBin = i;

  let first = 0;
  while (first < n && hist[first] === 0) first++;
  let last = n - 1;
  while (last >= 0 && hist[last] === 0) last--;
  if (first > last) return peakBin; // empty histogram

  const tailBin = peakBin - first > last - peakBin ? first : last;
  if (tailBin === peakBin) return peakBin;

  const x1 = peakBin;
  const y1 = hist[peakBin];
  const x2 = tailBin;
  const y2 = hist[tailBin];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const norm = Math.sqrt(dx * dx + dy * dy) || 1;

  const lo = Math.min(x1, x2);
  const hi = Math.max(x1, x2);
  let bestBin = peakBin;
  let bestDist = -1;
  for (let x = lo; x <= hi; x++) {
    const y = hist[x];
    const dist = Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / norm;
    if (dist > bestDist) {
      bestDist = dist;
      bestBin = x;
    }
  }
  return bestBin;
}

export type ThresholdMethod = 'triangle' | 'otsu' | 'manual';

/** Shared by pass A and the deskewed bbox re-threshold — same method, applied twice. */
export function thresholdValueFor(data: Float32Array, method: ThresholdMethod, manualValue?: number): number {
  if (method === 'manual') {
    if (manualValue !== undefined) return manualValue;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < data.length; i++) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
    }
    return (min + max) / 2;
  }
  const { hist, min, max } = buildHistogram(data);
  const smoothed = smooth5tap(hist);
  const bin = method === 'otsu' ? otsuThresholdBin(smoothed) : triangleThresholdBin(smoothed);
  return binToValue(bin, min, max);
}

/** Classic between-class-variance maximization. Offered as an alternative, not the default. */
export function otsuThresholdBin(hist: ArrayLike<number>): number {
  const n = hist.length;
  let total = 0;
  let sumAll = 0;
  for (let i = 0; i < n; i++) {
    total += hist[i];
    sumAll += i * hist[i];
  }
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 0;
  for (let t = 0; t < n; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const varBetween = wB * wF * (mB - mF) * (mB - mF);
    if (varBetween > maxVar) {
      maxVar = varBetween;
      threshold = t;
    }
  }
  return threshold;
}
