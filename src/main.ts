import type { WorkerRequest, WorkerResponse, RecomputeOutput } from './worker';
import { makeInitialState, UndoStack, type State } from './state';
import type { Rect } from './types';

const TOOL_VERSION = '0.1.0';

const fileInput = document.getElementById('file-input') as HTMLInputElement;
const output = document.getElementById('output') as HTMLPreElement;
const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

const invertToggle = document.getElementById('invert-toggle') as HTMLInputElement;
const thresholdMethodSel = document.getElementById('threshold-method') as HTMLSelectElement;
const thresholdManualSlider = document.getElementById('threshold-manual') as HTMLInputElement;
const angleAutoToggle = document.getElementById('angle-auto') as HTMLInputElement;
const angleSlider = document.getElementById('angle-slider') as HTMLInputElement;
const angleValueLabel = document.getElementById('angle-value') as HTMLSpanElement;
const paddingSlider = document.getElementById('padding-slider') as HTMLInputElement;
const cropXInput = document.getElementById('crop-x') as HTMLInputElement;
const cropYInput = document.getElementById('crop-y') as HTMLInputElement;
const cropWInput = document.getElementById('crop-w') as HTMLInputElement;
const cropHInput = document.getElementById('crop-h') as HTMLInputElement;
const maskToggle = document.getElementById('mask-toggle') as HTMLInputElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const redoBtn = document.getElementById('redo-btn') as HTMLButtonElement;
const exportPng16Btn = document.getElementById('export-png16-btn') as HTMLButtonElement;
const exportPng8Btn = document.getElementById('export-png8-btn') as HTMLButtonElement;
const exportRecordBtn = document.getElementById('export-record-btn') as HTMLButtonElement;
const batchFileInput = document.getElementById('batch-file-input') as HTMLInputElement;
const batchProcessBtn = document.getElementById('batch-process-btn') as HTMLButtonElement;
const batchStatus = document.getElementById('batch-status') as HTMLPreElement;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

let currentState: State | null = null;
let latest: RecomputeOutput | null = null;
let currentFilename = 'blot';
const undo = new UndoStack();

const overlayCanvas = document.createElement('canvas');
const overlayCtx = overlayCanvas.getContext('2d')!;

// --- rendering ---------------------------------------------------------

let draftCrop: Rect | null = null; // live rect during a drag, before commit

function activeCrop(): Rect | null {
  return draftCrop ?? currentState?.crop ?? null;
}

function render() {
  if (!latest || !currentState) return;
  canvas.width = latest.preview.width;
  canvas.height = latest.preview.height;
  const clamped = new Uint8ClampedArray(latest.preview.data.buffer as ArrayBuffer);
  ctx.putImageData(new ImageData(clamped, latest.preview.width, latest.preview.height), 0, 0);

  if (currentState.showMask) {
    const { data, w, h } = latest.mask;
    overlayCanvas.width = w;
    overlayCanvas.height = h;
    const overlay = overlayCtx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      if (data[i]) {
        overlay.data[i * 4] = 255;
        overlay.data[i * 4 + 1] = 0;
        overlay.data[i * 4 + 2] = 0;
        overlay.data[i * 4 + 3] = 90;
      }
    }
    overlayCtx.putImageData(overlay, 0, 0);
    ctx.drawImage(overlayCanvas, 0, 0);
  }

  const crop = activeCrop();
  if (crop) drawCropRect(crop);
}

const HANDLE_SIZE = 10;
type HandleName = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se';

function handlePositions(rect: Rect): Record<HandleName, { x: number; y: number }> {
  const { x, y, w, h } = rect;
  return {
    nw: { x, y },
    n: { x: x + w / 2, y },
    ne: { x: x + w, y },
    w: { x, y: y + h / 2 },
    e: { x: x + w, y: y + h / 2 },
    sw: { x, y: y + h },
    s: { x: x + w / 2, y: y + h },
    se: { x: x + w, y: y + h },
  };
}

function drawCropRect(rect: Rect) {
  ctx.save();
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 2;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.fillStyle = '#00e5ff';
  for (const p of Object.values(handlePositions(rect))) {
    ctx.fillRect(p.x - HANDLE_SIZE / 2, p.y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
  }
  ctx.restore();
}

// --- state commit / worker round-trip -----------------------------------

function syncControlsFromState(state: State) {
  invertToggle.checked = state.invert;
  thresholdMethodSel.value = state.thresholdMethod;
  thresholdManualSlider.value = String(state.thresholdManual);
  thresholdManualSlider.disabled = state.thresholdMethod !== 'manual';
  angleAutoToggle.checked = state.angleAuto;
  angleSlider.value = String(state.angleDeg);
  angleSlider.disabled = state.angleAuto;
  angleValueLabel.textContent = `${state.angleDeg.toFixed(2)}°`;
  paddingSlider.value = String(state.padding);
  maskToggle.checked = state.showMask;
  cropXInput.value = String(Math.round(state.crop.x));
  cropYInput.value = String(Math.round(state.crop.y));
  cropWInput.value = String(Math.round(state.crop.w));
  cropHInput.value = String(Math.round(state.crop.h));
  undoBtn.disabled = !undo.canUndo();
  redoBtn.disabled = !undo.canRedo();
}

function printOutput() {
  if (!currentState || !latest) return;
  output.textContent = JSON.stringify(
    {
      thresholdValue: latest.thresholdValue,
      componentCount: latest.componentCount,
      angleDeg: latest.angleDeg,
      angleMethod: latest.angleMethod,
      crop: currentState.crop,
      rotated: `${latest.rotatedW}x${latest.rotatedH}`,
    },
    null,
    2,
  );
}

let nextRequestId = 1;
let pendingCommit: State | null = null;
let pendingRequestId = -1;

/**
 * Controls that change mask/threshold/angle/crop go through the worker. Each
 * request carries a monotonic id; a stale response (superseded by a later
 * control change before the first one returned) is discarded rather than
 * getting matched to the wrong pending state.
 */
function requestRecompute(patch: Partial<State>) {
  if (!currentState) return;
  const pending: State = { ...currentState, ...patch };
  const id = nextRequestId++;
  const req: WorkerRequest = { kind: 'recompute', state: pending, id };
  worker.postMessage(req);
  pendingCommit = pending;
  pendingRequestId = id;
}

/** Crop-only edits never touch mask/threshold/angle, so they commit locally without a worker round-trip. */
function commitCropLocally(crop: Rect) {
  if (!currentState) return;
  currentState = { ...currentState, crop, cropManuallyEdited: true };
  undo.push(currentState);
  syncControlsFromState(currentState);
  printOutput();
  render();
}

worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  const msg = e.data;

  if (msg.kind === 'decode-ok') {
    currentState = makeInitialState(msg.meta.photometric);
    currentFilename = msg.filename.replace(/\.[^.]+$/, '');
    console.log(`[decode] ${msg.filename}`, msg.meta, msg.stats);
    exportPng16Btn.disabled = false;
    exportPng8Btn.disabled = false;
    exportRecordBtn.disabled = false;
    requestRecompute({});
    return;
  }

  if (msg.kind === 'decode-error') {
    console.error(`[decode] ${msg.filename}: ${msg.message}`);
    output.textContent = `Error: ${msg.message}`;
    currentState = null;
    latest = null;
    exportPng16Btn.disabled = true;
    exportPng8Btn.disabled = true;
    exportRecordBtn.disabled = true;
    return;
  }

  if (msg.kind === 'recompute-error') {
    if (msg.id !== pendingRequestId) return; // stale
    console.error(`[recompute] ${msg.message}`);
    output.textContent = `Error: ${msg.message}`;
    return;
  }

  if (msg.kind === 'export-error') {
    console.error(`[export] ${msg.message}`);
    output.textContent = `Export error: ${msg.message}`;
    return;
  }

  if (msg.kind === 'export-ok') {
    if (msg.id !== pendingExportRequestId || !pendingExportKind) return; // stale
    handleExportResult(pendingExportKind, msg);
    pendingExportKind = null;
    return;
  }

  if (msg.kind === 'batch-progress') {
    if (msg.id !== pendingBatchId) return;
    batchStatus.textContent = `Processing ${msg.completed}/${msg.total}: ${msg.filename}`;
    return;
  }

  if (msg.kind === 'batch-error') {
    if (msg.id !== pendingBatchId) return;
    batchStatus.textContent = `Batch error: ${msg.message}`;
    batchProcessBtn.disabled = false;
    return;
  }

  if (msg.kind === 'batch-ok') {
    if (msg.id !== pendingBatchId) return;
    downloadBytes(msg.zip, 'blot-batch.zip', 'application/zip');
    const lines = msg.summaries.map(
      (s) =>
        `${s.filename}: angle ${s.angleDeg.toFixed(2)}° (${s.angleMethod}), ${s.componentCount} band(s), ${s.outW}x${s.outH}`,
    );
    const errLines = msg.errors.map((e) => `ERROR ${e.filename}: ${e.message}`);
    batchStatus.textContent = [...lines, ...errLines].join('\n') || 'No files processed.';
    batchProcessBtn.disabled = false;
    return;
  }

  // recompute-ok
  if (msg.id !== pendingRequestId || !pendingCommit) return; // stale, discard
  let next = pendingCommit;
  if (!isRestoring && !next.cropManuallyEdited) {
    next = { ...next, crop: msg.suggestedCrop };
  }
  currentState = next;
  latest = msg;
  pendingCommit = null;
  if (!isRestoring) undo.push(currentState);
  isRestoring = false;
  syncControlsFromState(currentState);
  printOutput();
  render();
};

// --- file load -----------------------------------------------------------

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  file.arrayBuffer().then((buffer) => {
    const req: WorkerRequest = { kind: 'decode', filename: file.name, buffer };
    worker.postMessage(req, [buffer]);
  });
});

// --- controls --------------------------------------------------------------

invertToggle.addEventListener('change', () => requestRecompute({ invert: invertToggle.checked }));

thresholdMethodSel.addEventListener('change', () => {
  const method = thresholdMethodSel.value as State['thresholdMethod'];
  thresholdManualSlider.disabled = method !== 'manual';
  requestRecompute({ thresholdMethod: method });
});

thresholdManualSlider.addEventListener('change', () =>
  requestRecompute({ thresholdMethod: 'manual', thresholdManual: Number(thresholdManualSlider.value) }),
);

angleAutoToggle.addEventListener('change', () => {
  const auto = angleAutoToggle.checked;
  angleSlider.disabled = auto;
  const angleDeg = auto ? (currentState?.angleDeg ?? 0) : (latest?.angleDeg ?? 0);
  requestRecompute({ angleAuto: auto, angleDeg });
});

angleSlider.addEventListener('input', () => {
  angleValueLabel.textContent = `${Number(angleSlider.value).toFixed(2)}°`;
});
angleSlider.addEventListener('change', () => requestRecompute({ angleDeg: Number(angleSlider.value) }));

paddingSlider.addEventListener('change', () => requestRecompute({ padding: Number(paddingSlider.value) }));

maskToggle.addEventListener('change', () => {
  if (!currentState) return;
  currentState = { ...currentState, showMask: maskToggle.checked };
  undo.push(currentState);
  syncControlsFromState(currentState);
  render();
});

function clampCropRect(rect: Rect): Rect {
  const w = latest?.rotatedW ?? rect.w;
  const h = latest?.rotatedH ?? rect.h;
  let { x, y, w: rw, h: rh } = rect;
  rw = Math.max(1, Math.min(rw, w));
  rh = Math.max(1, Math.min(rh, h));
  x = Math.max(0, Math.min(x, w - rw));
  y = Math.max(0, Math.min(y, h - rh));
  return { x, y, w: rw, h: rh };
}

function readCropFields(): Rect {
  return {
    x: Number(cropXInput.value) || 0,
    y: Number(cropYInput.value) || 0,
    w: Number(cropWInput.value) || 1,
    h: Number(cropHInput.value) || 1,
  };
}

for (const el of [cropXInput, cropYInput, cropWInput, cropHInput]) {
  el.addEventListener('change', () => commitCropLocally(clampCropRect(readCropFields())));
}

// --- undo / redo -----------------------------------------------------------

let isRestoring = false;

function restoreState(s: State | null) {
  if (!s) return;
  isRestoring = true;
  currentState = s;
  syncControlsFromState(s);
  const id = nextRequestId++;
  pendingCommit = s;
  pendingRequestId = id;
  const req: WorkerRequest = { kind: 'recompute', state: s, id };
  worker.postMessage(req);
}

undoBtn.addEventListener('click', () => restoreState(undo.undo()));
redoBtn.addEventListener('click', () => restoreState(undo.redo()));

// --- crop drag interaction --------------------------------------------------

type DragMode = { kind: 'move'; startX: number; startY: number; orig: Rect } | { kind: 'resize'; handle: HandleName; orig: Rect };
let drag: DragMode | null = null;

function toCanvasCoords(evt: MouseEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return { x: (evt.clientX - rect.left) * scaleX, y: (evt.clientY - rect.top) * scaleY };
}

function hitTestHandle(pos: { x: number; y: number }, rect: Rect): HandleName | null {
  const handles = handlePositions(rect);
  for (const name of Object.keys(handles) as HandleName[]) {
    const p = handles[name];
    if (Math.abs(pos.x - p.x) <= HANDLE_SIZE && Math.abs(pos.y - p.y) <= HANDLE_SIZE) return name;
  }
  return null;
}

function insideRect(pos: { x: number; y: number }, rect: Rect): boolean {
  return pos.x >= rect.x && pos.x <= rect.x + rect.w && pos.y >= rect.y && pos.y <= rect.y + rect.h;
}

function resizeFromHandle(orig: Rect, handle: HandleName, pos: { x: number; y: number }): Rect {
  let { x, y, w, h } = orig;
  const right = orig.x + orig.w;
  const bottom = orig.y + orig.h;
  if (handle.includes('w')) {
    x = pos.x;
    w = right - x;
  }
  if (handle.includes('e')) {
    w = pos.x - x;
  }
  if (handle.includes('n')) {
    y = pos.y;
    h = bottom - y;
  }
  if (handle.includes('s')) {
    h = pos.y - y;
  }
  if (w < 1) {
    x = handle.includes('w') ? x + w - 1 : x;
    w = 1;
  }
  if (h < 1) {
    y = handle.includes('n') ? y + h - 1 : y;
    h = 1;
  }
  return { x, y, w, h };
}

canvas.addEventListener('mousedown', (evt) => {
  const crop = currentState?.crop;
  if (!crop) return;
  const pos = toCanvasCoords(evt);
  const handle = hitTestHandle(pos, crop);
  if (handle) {
    drag = { kind: 'resize', handle, orig: crop };
  } else if (insideRect(pos, crop)) {
    drag = { kind: 'move', startX: pos.x, startY: pos.y, orig: crop };
  }
});

window.addEventListener('mousemove', (evt) => {
  if (!drag) return;
  const pos = toCanvasCoords(evt);
  if (drag.kind === 'resize') {
    draftCrop = clampCropRect(resizeFromHandle(drag.orig, drag.handle, pos));
  } else {
    const dx = pos.x - drag.startX;
    const dy = pos.y - drag.startY;
    draftCrop = clampCropRect({ ...drag.orig, x: drag.orig.x + dx, y: drag.orig.y + dy });
  }
  render();
});

window.addEventListener('mouseup', () => {
  if (!drag) return;
  drag = null;
  if (draftCrop) {
    const crop = draftCrop;
    draftCrop = null;
    commitCropLocally(crop);
  }
});

canvas.tabIndex = 0;
canvas.addEventListener('keydown', (evt) => {
  if (!currentState) return;
  const step = evt.shiftKey ? 10 : 1;
  let dx = 0;
  let dy = 0;
  if (evt.key === 'ArrowLeft') dx = -step;
  else if (evt.key === 'ArrowRight') dx = step;
  else if (evt.key === 'ArrowUp') dy = -step;
  else if (evt.key === 'ArrowDown') dy = step;
  else return;
  evt.preventDefault();
  const crop = currentState.crop;
  commitCropLocally(clampCropRect({ ...crop, x: crop.x + dx, y: crop.y + dy }));
});

// --- export ------------------------------------------------------------

type ExportKind = 'png16' | 'png8' | 'record';
let pendingExportKind: ExportKind | null = null;
let pendingExportRequestId = -1;

function requestExport(kind: ExportKind) {
  if (!currentState || !latest) return;
  const id = nextRequestId++;
  const req: WorkerRequest = {
    kind: 'export',
    invert: currentState.invert,
    angleDeg: latest.angleDeg, // resolved value — same one the displayed crop is based on
    crop: currentState.crop,
    toolVersion: TOOL_VERSION,
    id,
  };
  worker.postMessage(req);
  pendingExportKind = kind;
  pendingExportRequestId = id;
}

function downloadBytes(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function handleExportResult(kind: ExportKind, msg: Extract<WorkerResponse, { kind: 'export-ok' }>) {
  if (kind === 'png16') {
    downloadBytes(msg.png16, `${currentFilename}.png`, 'image/png');
    return;
  }
  if (kind === 'record') {
    const json = JSON.stringify(msg.record, null, 2);
    downloadBytes(new TextEncoder().encode(json), `${currentFilename}.processing-record.json`, 'application/json');
    return;
  }
  // png8, via canvas per spec — lossy, figure-only
  const c = document.createElement('canvas');
  c.width = msg.previewRGBA.width;
  c.height = msg.previewRGBA.height;
  const cctx = c.getContext('2d')!;
  const clamped = new Uint8ClampedArray(msg.previewRGBA.data.buffer as ArrayBuffer);
  cctx.putImageData(new ImageData(clamped, msg.previewRGBA.width, msg.previewRGBA.height), 0, 0);
  c.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentFilename}.8bit.png`;
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
}

exportPng16Btn.addEventListener('click', () => requestExport('png16'));
exportPng8Btn.addEventListener('click', () => requestExport('png8'));
exportRecordBtn.addEventListener('click', () => requestExport('record'));

// --- batch --------------------------------------------------------------

let batchFiles: File[] = [];
let pendingBatchId = -1;

batchFileInput.addEventListener('change', () => {
  batchFiles = Array.from(batchFileInput.files ?? []);
  batchProcessBtn.disabled = batchFiles.length === 0;
  batchStatus.textContent = batchFiles.length ? `${batchFiles.length} file(s) selected` : '';
});

batchProcessBtn.addEventListener('click', async () => {
  if (batchFiles.length === 0) return;
  batchProcessBtn.disabled = true;
  batchStatus.textContent = `Reading ${batchFiles.length} file(s)...`;
  const files = await Promise.all(batchFiles.map(async (f) => ({ filename: f.name, buffer: await f.arrayBuffer() })));
  const id = nextRequestId++;
  pendingBatchId = id;
  const req: WorkerRequest = { kind: 'batch', files, toolVersion: TOOL_VERSION, id };
  worker.postMessage(
    req,
    files.map((f) => f.buffer),
  );
});
