import { decodeTiff, type SourceMeta } from './decode/decode';
import { toPreview } from './preview/preview';
import { analyzePassA } from './analysis/analyze';
import { detectAngle, estimateBandHeight } from './analysis/angle';
import { deriveCrop } from './analysis/deriveCrop';
import { warpRotate } from './export/warp';
import { invertBlot } from './export/invert';
import { runExportPipeline } from './export/pipeline';
import { encodePng16 } from './export/png16';
import { buildProcessingRecord, type ProcessingRecord } from './export/processingRecord';
import { processSingle, normalizeBatch, buildBatchZip, type BatchResultSummary } from './batch/batchProcess';
import type { BlotData, Rect } from './types';
import type { State } from './state';

export type WorkerRequest =
  | { kind: 'decode'; filename: string; buffer: ArrayBuffer }
  | { kind: 'recompute'; state: State; id: number }
  | { kind: 'export'; invert: boolean; angleDeg: number; crop: Rect; toolVersion: string; id: number }
  | { kind: 'batch'; files: { filename: string; buffer: ArrayBuffer }[]; toolVersion: string; id: number };

export type RecomputeOutput = {
  preview: { data: Uint8ClampedArray; width: number; height: number };
  mask: { data: Uint8Array; w: number; h: number };
  thresholdValue: number;
  componentCount: number;
  angleDeg: number;
  angleMethod: 'ransac' | 'profile-fallback' | 'manual';
  suggestedCrop: Rect;
  rotatedW: number;
  rotatedH: number;
};

export type ExportOutput = {
  png16: Uint8Array;
  previewRGBA: { data: Uint8ClampedArray; width: number; height: number };
  record: ProcessingRecord;
  outW: number;
  outH: number;
};

export type WorkerResponse =
  | { kind: 'decode-ok'; filename: string; stats: { min: number; max: number; mean: number }; meta: SourceMeta }
  | { kind: 'decode-error'; filename: string; message: string }
  | ({ kind: 'recompute-ok'; id: number } & RecomputeOutput)
  | { kind: 'recompute-error'; id: number; message: string }
  | ({ kind: 'export-ok'; id: number } & ExportOutput)
  | { kind: 'export-error'; id: number; message: string }
  | { kind: 'batch-progress'; id: number; completed: number; total: number; filename: string }
  | {
      kind: 'batch-ok';
      id: number;
      zip: Uint8Array;
      summaries: BatchResultSummary[];
      errors: { filename: string; message: string }[];
    }
  | { kind: 'batch-error'; id: number; message: string };

let cached: { blot: BlotData; meta: SourceMeta } | null = null;

function recompute(state: State): RecomputeOutput {
  if (!cached) throw new Error('recompute requested before a file was decoded');
  const { blot, meta } = cached;

  const manualThreshold = state.thresholdMethod === 'manual' ? state.thresholdManual : undefined;
  const passA = analyzePassA(blot, meta.photometric, state.thresholdMethod, manualThreshold);

  let angleDeg: number;
  let angleMethod: RecomputeOutput['angleMethod'];
  if (state.angleAuto) {
    const angle = detectAngle(passA.keptComponents, passA.mask, passA.w, passA.h);
    angleDeg = angle.angleDeg;
    angleMethod = angle.method;
  } else {
    angleDeg = state.angleDeg;
    angleMethod = 'manual';
  }

  const bandHeight = estimateBandHeight(passA.keptComponents);
  const cropResult = deriveCrop(blot, meta.photometric, angleDeg, bandHeight, state.thresholdMethod, manualThreshold, state.padding);

  // Preview must be shown post-rotation (deskewed), using the exact same warp
  // as the export branch would, so the crop rect the user drags lines up
  // with what actually gets cropped. warpRotate and deriveCrop's internal
  // rotate share identical expand-canvas math, so their dimensions match.
  const previewSource = state.invert ? invertBlot(blot) : blot;
  const forPreview = warpRotate(previewSource, angleDeg);
  const preview = toPreview(forPreview);

  return {
    preview: { data: preview.data, width: preview.width, height: preview.height },
    // Overlay mask must live in the same (rotated) coordinate space as the
    // preview and crop, so this is deriveCrop's pass-B mask, not pass A's.
    mask: { data: cropResult.keptMask, w: cropResult.rotatedW, h: cropResult.rotatedH },
    thresholdValue: passA.thresholdValue,
    componentCount: cropResult.keptComponents.length,
    angleDeg,
    angleMethod,
    suggestedCrop: cropResult.crop,
    rotatedW: cropResult.rotatedW,
    rotatedH: cropResult.rotatedH,
  };
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const post = (response: WorkerResponse, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(response, transfer);

  if (msg.kind === 'decode') {
    try {
      const result = await decodeTiff(msg.buffer, msg.filename);
      cached = { blot: result.blot, meta: result.meta };

      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      for (let i = 0; i < result.blot.data.length; i++) {
        const v = result.blot.data[i];
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
      }
      post({
        kind: 'decode-ok',
        filename: msg.filename,
        stats: { min, max, mean: sum / result.blot.data.length },
        meta: result.meta,
      });
    } catch (err) {
      cached = null;
      post({ kind: 'decode-error', filename: msg.filename, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (msg.kind === 'recompute') {
    try {
      const out = recompute(msg.state);
      post({ kind: 'recompute-ok', id: msg.id, ...out }, [out.preview.data.buffer, out.mask.data.buffer]);
    } catch (err) {
      post({ kind: 'recompute-error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (msg.kind === 'export') {
    try {
      if (!cached) throw new Error('export requested before a file was decoded');
      const { output, operations } = runExportPipeline(cached.blot, msg.invert, msg.angleDeg, msg.crop);
      const png16 = encodePng16(output);
      const preview = toPreview(output);
      const record = buildProcessingRecord(cached.meta, operations, msg.toolVersion);
      const out: ExportOutput = {
        png16,
        previewRGBA: { data: preview.data, width: preview.width, height: preview.height },
        record,
        outW: output.w,
        outH: output.h,
      };
      post({ kind: 'export-ok', id: msg.id, ...out }, [png16.buffer, preview.data.buffer]);
    } catch (err) {
      post({ kind: 'export-error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (msg.kind === 'batch') {
    try {
      const processed = [];
      const errors: { filename: string; message: string }[] = [];
      for (let i = 0; i < msg.files.length; i++) {
        const file = msg.files[i];
        try {
          const { blot, meta } = await decodeTiff(file.buffer, file.filename);
          processed.push(processSingle(blot, meta));
        } catch (err) {
          errors.push({ filename: file.filename, message: err instanceof Error ? err.message : String(err) });
        }
        post({ kind: 'batch-progress', id: msg.id, completed: i + 1, total: msg.files.length, filename: file.filename });
      }
      const normalized = normalizeBatch(processed);
      const { zip, summaries } = buildBatchZip(normalized, msg.toolVersion);
      post({ kind: 'batch-ok', id: msg.id, zip, summaries, errors }, [zip.buffer]);
    } catch (err) {
      post({ kind: 'batch-error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    }
  }
};
