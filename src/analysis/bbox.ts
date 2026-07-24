import type { Rect } from '../types';

export function unionBbox(comps: Array<{ bbox: Rect }>): Rect | null {
  if (comps.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of comps) {
    if (c.bbox.x < minX) minX = c.bbox.x;
    if (c.bbox.y < minY) minY = c.bbox.y;
    if (c.bbox.x + c.bbox.w > maxX) maxX = c.bbox.x + c.bbox.w;
    if (c.bbox.y + c.bbox.h > maxY) maxY = c.bbox.y + c.bbox.h;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Pad by a fraction of the larger dimension, then clamp to the canvas. */
export function padAndClamp(rect: Rect, paddingFraction: number, canvasW: number, canvasH: number): Rect {
  const pad = Math.max(rect.w, rect.h) * paddingFraction;
  let x = rect.x - pad;
  let y = rect.y - pad;
  let w = rect.w + 2 * pad;
  let h = rect.h + 2 * pad;

  if (x < 0) {
    w += x;
    x = 0;
  }
  if (y < 0) {
    h += y;
    y = 0;
  }
  if (x + w > canvasW) w = canvasW - x;
  if (y + h > canvasH) h = canvasH - y;

  return { x, y, w: Math.max(0, w), h: Math.max(0, h) };
}
