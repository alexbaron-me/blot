# Western Blot Cleanup — Implementation Spec

## Goal

Client-side web app. Load 16-bit TIFF western blot from imager. Auto: invert, deskew so band row sits horizontal, crop to band bounding box. User adjusts crop after. Export lossless 16-bit PNG.

No server. No upload. All processing in browser.

## Hard constraints

- **Input: 16-bit TIFF** from imager (ChemiDoc, LI-COR, Typhoon/Amersham `.gel`). 8-bit TIFF also possible.
- **Layout: one horizontal row of lane bands.** Not stacked multi-panel.
- Desktop only. Images ≤ ~4 MP → perf near-irrelevant, optimize for correctness and clarity.
- **Never round-trip pixel data through Canvas2D.** Canvas is 8-bit. Destroys faint bands.
- Output must be scientifically defensible. See Integrity section — not optional.

## Stack

- TypeScript + Vite. No framework needed; plain DOM fine. Small state, single view.
- `utif` — TIFF decode. (`geotiff` only if a real file fails utif; do not add preemptively.)
- `pako` — deflate for PNG-16 encoder.
- Web Worker for decode + processing. Transfer `ArrayBuffer`s. 4 MP LZW decode blocks main thread.
- Vitest for algo unit tests, run in Node against fixture files.
- **No OpenCV.js.** 9 MB wasm for ~300 LOC of algorithms. Rejected.

All algorithms are pure functions over `Float32Array`. Zero DOM coupling. Testable headless.

---

## Type discipline — non-negotiable

Two data branches must not alias. Enforce with branded types.

```ts
type Brand<T, B> = T & { readonly __brand: B };

/** Export-eligible pixel data. Only invert/warp/crop may touch it. */
type BlotData = Brand<{ data: Float32Array; w: number; h: number }, 'blot'>;

/** Analysis scratch. Dead end. Never becomes output. */
type AnalysisBuf = Brand<{ data: Float32Array; w: number; h: number }, 'analysis'>;

/** 8-bit RGBA for screen only. Dead end. */
type PreviewRGBA = Brand<ImageData, 'preview'>;
```

Rules, enforce by review + lint:
- `toAnalysis(BlotData) -> AnalysisBuf` — one way only.
- **No function anywhere returns `BlotData` derived from `AnalysisBuf` or `PreviewRGBA`.**
- `analyze(BlotData) -> { angleDeg: number; crop: Rect }` — analysis branch's only exit. Numbers, never pixels.

Reason: background subtraction, median blur, thresholding all make images *look* better. If any reaches export, downstream densitometry measures our estimate instead of the blot. Fabricated data.

---

## Stage 1 — Decode

Highest-risk stage. Build and validate this before anything else.

```
File -> ArrayBuffer -> UTIF.decode -> UTIF.decodeImage -> raw samples + IFD tags
```

Read these tags. **Do not assume defaults.**

| Tag | Name | Handling |
|---|---|---|
| 258 | BitsPerSample | 16 / 8 / 32. Branch. Reject anything else with clear error. |
| 262 | PhotometricInterpretation | `0` = MinIsWhite, `1` = MinIsBlack. **Derives default invert state.** Hardcoding "white bands on black" silently flips half of real inputs. |
| 277 | SamplesPerPixel | expect 1. If 3, take luminance, warn. |
| 33445 / 33446 | Amersham `.gel` MD_FileTag / MD_ScalePixel | square-root encoded data — see below |

**`.gel` linearization:** Typhoon/Amersham store `sqrt(intensity)`. Must linearize before any thresholding, else intensities lie:

```
linear = (raw / 65535)^2 * scale     // scale from tag 33446 (rational)
```

Verify against a real `.gel` file early. If tag absent, no linearization.

Output: `BlotData` with Float32 samples normalized to `0..1` over the **full type range** (`/65535`), not over the data's own min/max. Data-range normalization must never happen here — that's a display concern.

Also emit `SourceMeta { filename, sha256, bitsPerSample, photometric, gelLinearized, width, height }`.

## Stage 2 — Preview render

Raw 16-bit imager data uses maybe 5% of the range → naive preview looks black.

```ts
function toPreview(src: BlotData, lo = 0.001, hi = 0.999): PreviewRGBA
```

Percentile autoscale between `lo`/`hi` quantiles, linear map to 0–255, write RGBA. Percentiles from a 1024-bin histogram, not a full sort.

**Display window only.** Must not influence threshold, angle, crop, or export. Separate type exists to make the leak impossible.

## Stage 3 — Analysis branch

Input `BlotData`. Output `{ angleDeg, crop }`.

### 3.1 Prepare

1. Orient: if `photometric` says bands are dark-on-light, flip sign so **bands are high values** in the analysis buffer. Analysis always works on bands-bright.
2. Background subtract — **optional, off by default.** Large-kernel morphological opening (kernel ≫ band height, e.g. 4× band height) → subtract. Enable only if real files show vignette/gradient. Analysis buffer only.
3. Median 3×3. Kills hot pixels before they can become components. Always on.

### 3.2 Threshold

Histogram: **1024 bins**, then smooth with a 5-tap moving average. 65536-bin histogram is sparse and spiky; methods lock onto noise bins.

**Default method: Triangle (Rosin).** Line from histogram peak to far end of the tail; threshold = bin of max perpendicular distance to that line.

Rationale — blot histogram is ~98% background, ~2% band. Otsu maximizes between-class variance and gets dragged toward the huge background peak by the class imbalance → threshold too low → noise enters mask. Triangle is built for exactly one dominant peak with a weak long tail. **Otsu is the reflex answer here and is the wrong default.**

Offer Otsu and a manual slider as alternatives in UI. Do **not** implement Sauvola/Niblack or any local adaptive method — large empty regions make windows see only noise and hallucinate texture.

Threshold lives in Float32 data space. Preview autoscale must not touch it.

### 3.3 Connected components

8-connected labelling, two-pass union-find. Per component collect:

```ts
{ label, area, bbox: Rect, cx: number, cy: number }
```

`cx`/`cy` are **intensity-weighted** centroids over the pre-threshold Float32 values inside the component (`Σ v·x / Σ v`). Gives subpixel accuracy free — matters, RANSAC fits a line through these.

### 3.4 Speck filter — pass A (loose)

Purpose: protect angle detection. RANSAC is already outlier-robust, so stay loose.

Self-scaling threshold — never hardcode pixel counts, they depend on scan resolution:

```ts
const areas = comps.map(c => c.area).sort((a, b) => b - a);
const ref   = median(areas.slice(0, 12));   // typical band area
const keep  = comps.filter(c => c.area > 0.15 * ref);
```

Guard: if `comps.length < 3`, skip filtering — `ref` cannot be estimated from noise.

### 3.5 Angle detection

**Primary — RANSAC through band centroids.** Layout is a single horizontal row of lanes, so band centroids are collinear by construction. This is the literal statement of "align indicators horizontally."

```
iterations ~200
sample 2 centroids -> line
inliers = centroids with perpendicular distance < (median band height / 2)
keep best inlier set -> least-squares refit on inliers
angleDeg = atan2(dy, dx) in degrees
```

**Refine — projection profile.** RANSAC lands close; profile nails it.

```
for a in [angleDeg - 2 .. angleDeg + 2] step 0.05:
    rotate binary mask by -a (nearest-neighbour is fine, mask only)
    profile[y] = Σ_x mask[x,y]
    score = variance(profile)
take argmax
```

**Fallback** — if inliers < 3 or inlier ratio < 0.6: pure projection-profile search over **±15°**, coarse 1° then refine 0.05°.

Search range stays ±15° total. Scanner misalignment is never worse, and wider ranges invite the 90° failure mode.

**Do not implement PCA on foreground coordinates.** Fails on the most common blot layout. Do not implement Hough — blot band edges are soft, weak edges, heavy parameter tuning, no benefit here.

### 3.6 Bounding box

Operates on the **deskewed** mask, so re-derive:

1. Rotate analysis buffer by `-angleDeg`.
2. Re-threshold (same method).
3. **Morphological close**, wide horizontal kernel (~band height × 3 wide, 1–3 tall). Merges fragmented bands.
   Order matters: close **after** filter pass A, never before. Closing a speck into a nearby band welds them together and no later area filter can separate them.
4. CCL again.
5. **Speck filter — pass B (strict).** Area `> 0.4 * ref`, plus shape filters: aspect `w/h > 1`, fill `area / (w*h) > 0.4`. Catches elongated scratches that pass area alone.
   Stricter than pass A because bbox is a *union* — a single surviving dust mote in a corner expands the crop to the whole frame. Total failure from a 3 px blob.
6. `crop` = union of surviving bboxes, padded by `padding` (default 5% of the union's larger dimension), clamped to canvas.

## Stage 4 — Export branch

Only three operations may touch export pixels.

| Op | Effect |
|---|---|
| **Invert** | `1 - v`. Exactly reversible, information-preserving. |
| **Warp** | bilinear resample. Irreversible — the only unavoidable loss. **Skip entirely if `\|angle\| < 0.02°`.** |
| **Crop** | pure subsetting. Lossless. |

**Bilinear, not bicubic.** Bicubic overshoots at sharp band edges → ringing → values outside the original range → clamping → invented intensities beside every band. Bilinear cannot overshoot.

**Single warp pass.** Rotate the full-resolution `BlotData` once, around image centre, expanded canvas, then crop. Never crop→rotate→crop — double resampling, extra blur.

Median blur, background subtraction, thresholding, morphology: **must not appear in this branch at all.**

### PNG-16 encoder

Canvas cannot write 16-bit. Write it directly (~50 LOC):

- IHDR: `colorType 0` (greyscale), `bitDepth 16`
- Scanlines: filter byte `0x00` per row, samples **big-endian** `Uint16`
- IDAT: `pako.deflate(rawScanlines)`
- CRC32 per chunk, IEND

Value mapping: `round(clamp(v, 0, 1) * 65535)`.

Second button: 8-bit PNG via canvas, labelled explicitly as lossy/figure-only.

Do not re-encode TIFF. PNG-16 is better supported by ImageJ/Fiji, which is where output goes.

## Stage 5 — UI

Single page. Left: canvas. Right: controls.

State — everything re-derived from this, non-destructive by construction:

```ts
type State = {
  invert: boolean;          // default from tag 262
  thresholdMethod: 'triangle' | 'otsu' | 'manual';
  thresholdManual: number;
  bgSubtract: boolean;      // default false
  angleDeg: number;
  angleAuto: boolean;
  padding: number;          // fraction, default 0.05
  crop: Rect;
  showMask: boolean;
};
```

Controls:
- Invert toggle
- Threshold method select + manual slider
- Angle slider (±15°, 0.05° steps) + "auto" button — user must always be able to override detection
- Padding slider
- Crop rect: 8 drag handles, arrow-key nudge (1 px, shift = 10 px), numeric x/y/w/h fields, clamped
- **Mask overlay toggle — required, not a nice-to-have.** Translucent overlay of surviving components on the preview. When auto-crop misbehaves the user must see *what the algorithm considered a band*; without it the only available action is "retry and hope". Also makes the threshold slider interpretable.
- Undo/redo = state stack
- Export PNG-16 / Export PNG-8 / Export processing record

Re-render on every state change. Full re-derive at 4 MP is tens of ms — no incremental caching, no partial invalidation. Debounce with `requestAnimationFrame`.

## Integrity

Cropping and rotation of blots are disclosable manipulations under most journal policies. Bake in from the start:

`processing-record.json`, exported alongside the image:

```json
{
  "source": { "filename": "...", "sha256": "...", "bits": 16,
              "photometric": 0, "gelLinearized": true },
  "operations": [
    { "op": "invert" },
    { "op": "rotate", "degrees": -1.37, "interpolation": "bilinear" },
    { "op": "crop", "x": 112, "y": 340, "w": 890, "h": 210 }
  ],
  "notEdited": ["brightness", "contrast", "gamma", "background", "smoothing"],
  "tool": "blot-cleanup vX.Y.Z",
  "timestamp": "..."
}
```

App must **never** offer brightness/contrast/gamma adjustment. Out of scope permanently.

## Tests

**Identity test — highest value, catches the whole leak class:**
run full pipeline with `invert = false`, `angleDeg = 0`, `crop = full frame`. Assert exported `Uint16Array` is **byte-identical** to decoded input. Any drift means an analysis-branch operation leaked into export.

Others:
- Decode: one fixture per imager. Assert tag parsing, bit depth, `.gel` linearization.
- Triangle vs Otsu on a synthetic skewed histogram — assert Triangle sits higher.
- CCL on a hand-built mask with known component count/areas.
- RANSAC on synthetic centroids at known angle + 30% outliers → recovered angle within 0.1°.
- Full pipeline on a synthetic blot rotated by known angle → recovered angle within 0.05°, crop within 2 px.
- PNG-16 round-trip: encode → decode → byte-identical.

## Milestones

1. **Decode.** utif → tags 258/262/33445/33446 → `Float32Array` + stats to console. Test one file from *each* imager in use. `.gel` linearization settled before proceeding. **All project risk sits here.**
2. Percentile-autoscale preview render, separate `PreviewRGBA` type.
3. Triangle threshold + CCL + filter pass A. Mask overlay working.
4. Weighted centroids → RANSAC → profile refine → bilinear warp.
5. Close + filter pass B + union bbox + padding.
6. Crop handles, sliders, undo.
7. PNG-16 encoder + processing record.

Milestone 1 carries the risk. Everything after is routine.

## Non-goals

- Mobile
- Multi-panel / stacked blot layouts
- Densitometry, quantification, lane profiling
- Brightness / contrast / gamma / any intensity adjustment
- Server-side anything, accounts, storage
