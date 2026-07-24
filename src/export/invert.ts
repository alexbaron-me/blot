import type { BlotData } from '../types';
import { makeBlotData } from '../types';

/** Exactly reversible, information-preserving. */
export function invertBlot(blot: BlotData): BlotData {
  const data = new Float32Array(blot.data.length);
  for (let i = 0; i < data.length; i++) data[i] = 1 - blot.data[i];
  return makeBlotData(data, blot.w, blot.h);
}
