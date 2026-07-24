import type { BlotData } from '../types';
import { toAnalysis } from '../types';
import { medianBlur3x3, orient } from './prepare';
import { buildHistogram, binToValue, otsuThresholdBin, smooth5tap, triangleThresholdBin } from './threshold';
import { connectedComponents, type Component } from './ccl';
import { filterPassA } from './speckFilter';

export type ThresholdMethod = 'triangle' | 'otsu' | 'manual';

export type AnalysisPassAResult = {
  mask: Uint8Array;
  /** Mask restricted to components that survived filter pass A — what the UI overlay shows. */
  keptMask: Uint8Array;
  w: number;
  h: number;
  thresholdValue: number;
  allComponents: Component[];
  keptComponents: Component[];
};

/**
 * Stage 3 through 3.4 (speck filter pass A). Angle detection and the
 * deskewed bounding-box re-derivation are later stages.
 */
export function analyzePassA(
  blot: BlotData,
  photometric: number,
  method: ThresholdMethod = 'triangle',
  manualThreshold?: number,
): AnalysisPassAResult {
  const prepared = medianBlur3x3(orient(toAnalysis(blot), photometric));
  const { hist, min, max } = buildHistogram(prepared.data);
  const smoothed = smooth5tap(hist);

  let thresholdValue: number;
  if (method === 'manual') {
    thresholdValue = manualThreshold ?? (min + max) / 2;
  } else {
    const bin = method === 'otsu' ? otsuThresholdBin(smoothed) : triangleThresholdBin(smoothed);
    thresholdValue = binToValue(bin, min, max);
  }

  const { w, h, data } = prepared;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i] >= thresholdValue ? 1 : 0;

  const { components: allComponents, labels } = connectedComponents(mask, w, h, data);
  const keptComponents = filterPassA(allComponents);
  const keptLabels = new Set(keptComponents.map((c) => c.label));

  const keptMask = new Uint8Array(w * h);
  for (let i = 0; i < keptMask.length; i++) {
    keptMask[i] = labels[i] >= 0 && keptLabels.has(labels[i]) ? 1 : 0;
  }

  return { mask, keptMask, w, h, thresholdValue, allComponents, keptComponents };
}
