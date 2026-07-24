import type { Rect } from '../types';

export type Component = { label: number; area: number; bbox: Rect; cx: number; cy: number };

type Accum = {
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  sumV: number;
  sumVX: number;
  sumVY: number;
};

/**
 * 8-connected labelling, two-pass union-find. `intensity` should be the
 * pre-threshold Float32 buffer the mask was derived from — cx/cy are
 * intensity-weighted centroids over it (Σ v·x / Σ v), giving subpixel
 * accuracy the later RANSAC angle fit relies on.
 */
export type CCLResult = {
  components: Component[];
  /** finalId per pixel (matching Component.label), or -1 for background. */
  labels: Int32Array;
};

export function connectedComponents(mask: Uint8Array, w: number, h: number, intensity: Float32Array): CCLResult {
  const labels = new Int32Array(w * h);
  const parent: number[] = [0];
  let nextLabel = 0;

  function find(a: number): number {
    let root = a;
    while (parent[root] !== root) root = parent[root];
    while (parent[a] !== root) {
      const next = parent[a];
      parent[a] = root;
      a = next;
    }
    return root;
  }
  function union(a: number, b: number): void {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (mask[idx] === 0) continue;
      const neighborLabels: number[] = [];
      if (x > 0 && mask[idx - 1]) neighborLabels.push(labels[idx - 1]);
      if (y > 0) {
        if (mask[idx - w]) neighborLabels.push(labels[idx - w]);
        if (x > 0 && mask[idx - w - 1]) neighborLabels.push(labels[idx - w - 1]);
        if (x < w - 1 && mask[idx - w + 1]) neighborLabels.push(labels[idx - w + 1]);
      }
      if (neighborLabels.length === 0) {
        nextLabel++;
        parent[nextLabel] = nextLabel;
        labels[idx] = nextLabel;
      } else {
        const minLabel = Math.min(...neighborLabels);
        labels[idx] = minLabel;
        for (const l of neighborLabels) union(minLabel, l);
      }
    }
  }

  const finalIds = new Map<number, number>();
  const accums: Accum[] = [];
  const finalLabels = new Int32Array(w * h).fill(-1);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (labels[idx] === 0) continue;
      const root = find(labels[idx]);
      let finalId = finalIds.get(root);
      if (finalId === undefined) {
        finalId = accums.length;
        finalIds.set(root, finalId);
        accums.push({ area: 0, minX: x, maxX: x, minY: y, maxY: y, sumV: 0, sumVX: 0, sumVY: 0 });
      }
      finalLabels[idx] = finalId;
      const acc = accums[finalId];
      const v = intensity[idx];
      acc.area++;
      if (x < acc.minX) acc.minX = x;
      if (x > acc.maxX) acc.maxX = x;
      if (y < acc.minY) acc.minY = y;
      if (y > acc.maxY) acc.maxY = y;
      acc.sumV += v;
      acc.sumVX += v * x;
      acc.sumVY += v * y;
    }
  }

  const components = accums.map((acc, label) => ({
    label,
    area: acc.area,
    bbox: { x: acc.minX, y: acc.minY, w: acc.maxX - acc.minX + 1, h: acc.maxY - acc.minY + 1 },
    cx: acc.sumV > 0 ? acc.sumVX / acc.sumV : acc.minX + (acc.maxX - acc.minX) / 2,
    cy: acc.sumV > 0 ? acc.sumVY / acc.sumV : acc.minY + (acc.maxY - acc.minY) / 2,
  }));

  return { components, labels: finalLabels };
}
