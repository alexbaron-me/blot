import { decodeTiff, type SourceMeta } from './decode/decode';
import { toPreview } from './preview/preview';
import { analyzePassA } from './analysis/analyze';
import { detectAngle } from './analysis/angle';

export type WorkerRequest = { kind: 'decode'; filename: string; buffer: ArrayBuffer };
export type WorkerResponse =
  | {
      kind: 'decode-ok';
      filename: string;
      stats: { min: number; max: number; mean: number };
      meta: SourceMeta;
      preview: { data: Uint8ClampedArray; width: number; height: number };
      mask: { data: Uint8Array; w: number; h: number };
      thresholdValue: number;
      componentCount: number;
      angleDeg: number;
      angleMethod: 'ransac' | 'profile-fallback';
    }
  | { kind: 'decode-error'; filename: string; message: string };

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.kind !== 'decode') return;
  try {
    const result = await decodeTiff(msg.buffer, msg.filename);
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (let i = 0; i < result.blot.data.length; i++) {
      const v = result.blot.data[i];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    const preview = toPreview(result.blot);
    const analysis = analyzePassA(result.blot, result.meta.photometric);
    const angle = detectAngle(analysis.keptComponents, analysis.mask, analysis.w, analysis.h);

    const response: WorkerResponse = {
      kind: 'decode-ok',
      filename: msg.filename,
      stats: { min, max, mean: sum / result.blot.data.length },
      meta: result.meta,
      preview: { data: preview.data, width: preview.width, height: preview.height },
      mask: { data: analysis.keptMask, w: analysis.w, h: analysis.h },
      thresholdValue: analysis.thresholdValue,
      componentCount: analysis.keptComponents.length,
      angleDeg: angle.angleDeg,
      angleMethod: angle.method,
    };
    (self as unknown as Worker).postMessage(response, [preview.data.buffer, analysis.keptMask.buffer]);
  } catch (err) {
    const response: WorkerResponse = {
      kind: 'decode-error',
      filename: msg.filename,
      message: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(response);
  }
};
