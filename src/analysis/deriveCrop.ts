import type { BlotData, Rect } from '../types';
import { toAnalysis } from '../types';
import { medianBlur3x3, orient, rotateAnalysisNearest } from './prepare';
import { thresholdValueFor, type ThresholdMethod } from './threshold';
import { connectedComponents, type Component } from './ccl';
import { morphClose } from './morphology';
import { filterPassB } from './speckFilter';
import { unionBbox, padAndClamp } from './bbox';

export type DeriveCropResult = {
  /** Crop rect in the coordinate space of the deskewed (rotated, expanded-canvas) image. */
  crop: Rect;
  rotatedW: number;
  rotatedH: number;
  keptComponents: Component[];
  /** Pass-B survivors only, in the same rotated coordinate space as `crop` — for UI overlay. */
  keptMask: Uint8Array;
};

/**
 * Stage 3.6. Re-derives the bounding box on the *deskewed* mask — angle
 * detection already happened (milestone 4); this re-thresholds after
 * rotation, closes fragmented bands, strictly re-filters, and unions the
 * survivors into a padded crop rect.
 */
export function deriveCrop(
  blot: BlotData,
  photometric: number,
  angleDeg: number,
  bandHeight: number,
  method: ThresholdMethod = 'triangle',
  manualThreshold?: number,
  paddingFraction = 0.05,
): DeriveCropResult {
  const prepared = medianBlur3x3(orient(toAnalysis(blot), photometric));
  // angleDeg is already in "ready for warpRotate" convention (see detectAngle) —
  // apply it directly so this matches the same rotation the actual export would do.
  const rotated = rotateAnalysisNearest(prepared, angleDeg);
  const thresholdValue = thresholdValueFor(rotated.data, method, manualThreshold);

  const { w, h, data } = rotated;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i] >= thresholdValue ? 1 : 0;

  const kw = Math.max(1, Math.round((bandHeight || 1) * 3));
  const kh = 3;
  const closed = morphClose(mask, w, h, kw, kh);

  const { components, labels } = connectedComponents(closed, w, h, data);
  const keptComponents = filterPassB(components);
  const keptLabels = new Set(keptComponents.map((c) => c.label));

  const keptMask = new Uint8Array(w * h);
  for (let i = 0; i < keptMask.length; i++) {
    keptMask[i] = labels[i] >= 0 && keptLabels.has(labels[i]) ? 1 : 0;
  }

  const union = unionBbox(keptComponents);
  const crop = union ? padAndClamp(union, paddingFraction, w, h) : { x: 0, y: 0, w, h };

  return { crop, rotatedW: w, rotatedH: h, keptComponents, keptMask };
}
