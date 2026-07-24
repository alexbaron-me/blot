import type { BlotData, Rect } from '../types';
import { warpRotate } from './warp';
import { cropBlot } from './crop';
import { invertBlot } from './invert';

export type Operation =
  | { op: 'invert' }
  | { op: 'rotate'; degrees: number; interpolation: 'bilinear' }
  | { op: 'crop'; x: number; y: number; w: number; h: number }
  | { op: 'scale'; factor: number; w: number; h: number }
  | { op: 'pad'; x: number; targetW: number };

export type ExportResult = { output: BlotData; operations: Operation[] };

/**
 * Only these three operations may touch export pixels — see SPEC.md Stage 4.
 * Order matters: invert, then warp, then crop. A no-op step (angle under the
 * warp's own skip threshold, or a crop that's exactly the full frame) is
 * left out of the operations log rather than recorded as a meaningless step.
 * (Batch mode appends 'scale'/'pad' after this pipeline runs, for
 * cross-image lane-pitch alignment — see src/batch/batchProcess.ts.)
 */
export function runExportPipeline(src: BlotData, invert: boolean, angleDeg: number, crop: Rect): ExportResult {
  const operations: Operation[] = [];
  let cur = src;

  if (invert) {
    cur = invertBlot(cur);
    operations.push({ op: 'invert' });
  }

  if (Math.abs(angleDeg) >= 0.02) {
    cur = warpRotate(cur, angleDeg);
    operations.push({ op: 'rotate', degrees: angleDeg, interpolation: 'bilinear' });
  }

  const rx = Math.round(crop.x);
  const ry = Math.round(crop.y);
  const rw = Math.round(crop.w);
  const rh = Math.round(crop.h);
  const isFullFrame = rx === 0 && ry === 0 && rw === cur.w && rh === cur.h;
  if (!isFullFrame) {
    cur = cropBlot(cur, { x: rx, y: ry, w: rw, h: rh });
    operations.push({ op: 'crop', x: rx, y: ry, w: rw, h: rh });
  }

  return { output: cur, operations };
}
