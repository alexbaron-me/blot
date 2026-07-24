import type { BlotData, PreviewRGBA } from '../types';
import { makePreviewRGBA } from '../types';

const HIST_BINS = 1024;

/**
 * Percentile-autoscale display window. Raw imager data uses a small slice of
 * its range, so a naive linear map looks black. This is a display concern
 * only — must never feed back into threshold, angle, crop, or export.
 */
export function toPreview(src: BlotData, lo = 0.001, hi = 0.999): PreviewRGBA {
  const { data, w, h } = src;
  const n = data.length;

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const out = new Uint8ClampedArray(n * 4);
  const range = max - min;

  if (n === 0 || range <= 0) {
    // Degenerate (empty or perfectly flat) image: flat mid-gray, no NaNs.
    for (let i = 0; i < n; i++) {
      out[i * 4] = 128;
      out[i * 4 + 1] = 128;
      out[i * 4 + 2] = 128;
      out[i * 4 + 3] = 255;
    }
    return makePreviewRGBA(out, w, h);
  }

  const hist = new Uint32Array(HIST_BINS);
  for (let i = 0; i < n; i++) {
    let bin = Math.floor(((data[i] - min) / range) * HIST_BINS);
    if (bin >= HIST_BINS) bin = HIST_BINS - 1;
    if (bin < 0) bin = 0;
    hist[bin]++;
  }

  const loTarget = lo * n;
  const hiTarget = hi * n;
  let cum = 0;
  let loBin = 0;
  let hiBin = HIST_BINS - 1;
  let loFound = false;
  for (let b = 0; b < HIST_BINS; b++) {
    cum += hist[b];
    if (!loFound && cum >= loTarget) {
      loBin = b;
      loFound = true;
    }
    if (cum >= hiTarget) {
      hiBin = b;
      break;
    }
  }

  let loVal = min + (loBin / HIST_BINS) * range;
  let hiVal = min + ((hiBin + 1) / HIST_BINS) * range;
  if (hiVal <= loVal) {
    loVal = min;
    hiVal = max;
  }

  const scale = 255 / (hiVal - loVal);
  for (let i = 0; i < n; i++) {
    let t = (data[i] - loVal) * scale;
    if (t < 0) t = 0;
    else if (t > 255) t = 255;
    const o = i * 4;
    out[o] = t;
    out[o + 1] = t;
    out[o + 2] = t;
    out[o + 3] = 255;
  }

  return makePreviewRGBA(out, w, h);
}
