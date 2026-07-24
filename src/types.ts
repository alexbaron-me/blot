export type Brand<T, B> = T & { readonly __brand: B };

/** Export-eligible pixel data. Only invert/warp/crop may touch it. */
export type BlotData = Brand<{ data: Float32Array; w: number; h: number }, 'blot'>;

/** Analysis scratch. Dead end. Never becomes output. */
export type AnalysisBuf = Brand<{ data: Float32Array; w: number; h: number }, 'analysis'>;

/** 8-bit RGBA for screen only. Dead end. */
export type PreviewRGBA = Brand<ImageData, 'preview'>;

export type Rect = { x: number; y: number; w: number; h: number };

export function makeBlotData(data: Float32Array, w: number, h: number): BlotData {
  return { data, w, h } as BlotData;
}

/** One-way conversion into analysis-only scratch. Never reverse this. */
export function toAnalysis(src: BlotData): AnalysisBuf {
  return { data: src.data.slice(), w: src.w, h: src.h } as AnalysisBuf;
}

/**
 * Duck-types as ImageData ({ data, width, height }) without depending on the
 * ImageData constructor, which doesn't exist in Node (tests) or Worker scope
 * on all engines.
 */
export function makePreviewRGBA(data: Uint8ClampedArray, width: number, height: number): PreviewRGBA {
  return { data, width, height } as unknown as PreviewRGBA;
}
