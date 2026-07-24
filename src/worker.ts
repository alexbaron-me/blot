import { decodeTiff } from './decode/decode';

export type WorkerRequest = { kind: 'decode'; filename: string; buffer: ArrayBuffer };
export type WorkerResponse =
  | { kind: 'decode-ok'; filename: string; stats: { min: number; max: number; mean: number }; meta: unknown }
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
    const response: WorkerResponse = {
      kind: 'decode-ok',
      filename: msg.filename,
      stats: { min, max, mean: sum / result.blot.data.length },
      meta: result.meta,
    };
    (self as unknown as Worker).postMessage(response);
  } catch (err) {
    const response: WorkerResponse = {
      kind: 'decode-error',
      filename: msg.filename,
      message: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(response);
  }
};
