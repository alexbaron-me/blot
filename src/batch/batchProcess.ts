import type { BlotData } from '../types';
import type { SourceMeta } from '../decode/decode';
import { analyzePassA } from '../analysis/analyze';
import { detectAngle, estimateBandHeight } from '../analysis/angle';
import { deriveCrop } from '../analysis/deriveCrop';
import { runExportPipeline, type Operation } from '../export/pipeline';
import { resizeBlot } from '../export/resize';
import { padBlot, padLeftFor } from '../export/pad';
import { encodePng16 } from '../export/png16';
import { buildProcessingRecord } from '../export/processingRecord';
import { buildZip } from '../export/zip';

export type ProcessedItem = {
  filename: string;
  meta: SourceMeta;
  output: BlotData;
  operations: Operation[];
  lanePitchPx: number | null;
  angleDeg: number;
  angleMethod: 'ransac' | 'profile-fallback';
  componentCount: number;
};

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Median center-to-center spacing between adjacent kept bands ("lane
 * pitch") — the shared measurement batch normalization scales every image
 * to, so lanes from different blots line up when stacked in a slide.
 * Needs at least 2 lanes to mean anything.
 */
export function lanePitch(componentsCx: number[]): number | null {
  if (componentsCx.length < 2) return null;
  const sorted = [...componentsCx].sort((a, b) => a - b);
  const diffs: number[] = [];
  for (let i = 1; i < sorted.length; i++) diffs.push(sorted[i] - sorted[i - 1]);
  return median(diffs);
}

/**
 * Runs the same auto pipeline as the interactive default state (triangle
 * threshold, auto angle, auto crop) on one decoded file. Invert is always
 * on for batch mode, regardless of source photometric — see caller.
 */
export function processSingle(blot: BlotData, meta: SourceMeta): ProcessedItem {
  const passA = analyzePassA(blot, meta.photometric);
  const angle = detectAngle(passA.keptComponents, passA.mask, passA.w, passA.h);
  const bandHeight = estimateBandHeight(passA.keptComponents);
  const cropResult = deriveCrop(blot, meta.photometric, angle.angleDeg, bandHeight);

  const { output, operations } = runExportPipeline(blot, true, angle.angleDeg, cropResult.crop);

  return {
    filename: meta.filename,
    meta,
    output,
    operations,
    lanePitchPx: lanePitch(cropResult.keptComponents.map((c) => c.cx)),
    angleDeg: angle.angleDeg,
    angleMethod: angle.method,
    componentCount: cropResult.keptComponents.length,
  };
}

/**
 * Scales each image uniformly so its lane pitch matches the widest pitch in
 * the batch (upscale only — nothing loses resolution), then pads every
 * image to the widest resulting canvas so all crops share one pixel width.
 * Height is left to vary; that's the tradeoff for keeping lanes aligned
 * when the images are stacked vertically in a slide. Images with fewer than
 * two lanes (no pitch measurement) are left at scale 1 and only padded.
 */
export function normalizeBatch(items: ProcessedItem[]): ProcessedItem[] {
  const pitches = items.map((i) => i.lanePitchPx).filter((p): p is number => p !== null && p > 0);
  const targetPitch = pitches.length > 0 ? Math.max(...pitches) : null;

  const scaled = items.map((item) => {
    const scale = targetPitch && item.lanePitchPx ? targetPitch / item.lanePitchPx : 1;
    const newW = Math.max(1, Math.round(item.output.w * scale));
    const newH = Math.max(1, Math.round(item.output.h * scale));
    if (newW === item.output.w && newH === item.output.h) return item;
    return {
      ...item,
      output: resizeBlot(item.output, newW, newH),
      operations: [...item.operations, { op: 'scale' as const, factor: scale, w: newW, h: newH }],
    };
  });

  const targetWidth = Math.max(...scaled.map((i) => i.output.w));

  return scaled.map((item) => {
    if (item.output.w === targetWidth) return item;
    const x = padLeftFor(item.output.w, targetWidth);
    return {
      ...item,
      output: padBlot(item.output, targetWidth, 0),
      operations: [...item.operations, { op: 'pad' as const, x, targetW: targetWidth }],
    };
  });
}

export type BatchResultSummary = {
  filename: string;
  angleDeg: number;
  angleMethod: string;
  componentCount: number;
  outW: number;
  outH: number;
};

/** PNG-16 + processing-record.json per file, packed into one ZIP. Duplicate base filenames get a numeric suffix. */
export function buildBatchZip(
  items: ProcessedItem[],
  toolVersion: string,
): { zip: Uint8Array; summaries: BatchResultSummary[] } {
  const entries: { name: string; data: Uint8Array }[] = [];
  const summaries: BatchResultSummary[] = [];
  const usedNames = new Set<string>();

  for (const item of items) {
    const base = item.filename.replace(/\.[^.]+$/, '');
    let name = base;
    let n = 2;
    while (usedNames.has(name)) name = `${base}-${n++}`;
    usedNames.add(name);

    const png16 = encodePng16(item.output);
    const record = buildProcessingRecord(item.meta, item.operations, toolVersion);
    entries.push({ name: `${name}.png`, data: png16 });
    entries.push({
      name: `${name}.processing-record.json`,
      data: new TextEncoder().encode(JSON.stringify(record, null, 2)),
    });

    summaries.push({
      filename: item.filename,
      angleDeg: item.angleDeg,
      angleMethod: item.angleMethod,
      componentCount: item.componentCount,
      outW: item.output.w,
      outH: item.output.h,
    });
  }

  return { zip: buildZip(entries), summaries };
}
