import type { WorkerRequest, WorkerResponse } from './worker';

const fileInput = document.getElementById('file-input') as HTMLInputElement;
const output = document.getElementById('output') as HTMLPreElement;
const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const maskToggle = document.getElementById('mask-toggle') as HTMLInputElement;
const ctx = canvas.getContext('2d')!;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

let lastMsg: Extract<WorkerResponse, { kind: 'decode-ok' }> | null = null;

// putImageData overwrites raw pixel bytes with no alpha compositing, so the
// overlay has to be rendered on its own canvas and drawn in via drawImage
// (which does composite) to stay translucent over the preview underneath.
const overlayCanvas = document.createElement('canvas');
const overlayCtx = overlayCanvas.getContext('2d')!;

function render() {
  if (!lastMsg) return;
  canvas.width = lastMsg.preview.width;
  canvas.height = lastMsg.preview.height;
  const clamped = new Uint8ClampedArray(lastMsg.preview.data.buffer as ArrayBuffer);
  ctx.putImageData(new ImageData(clamped, lastMsg.preview.width, lastMsg.preview.height), 0, 0);

  if (maskToggle.checked) {
    const { data, w, h } = lastMsg.mask;
    overlayCanvas.width = w;
    overlayCanvas.height = h;
    const overlay = overlayCtx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      if (data[i]) {
        overlay.data[i * 4] = 255;
        overlay.data[i * 4 + 1] = 0;
        overlay.data[i * 4 + 2] = 0;
        overlay.data[i * 4 + 3] = 110;
      }
    }
    overlayCtx.putImageData(overlay, 0, 0);
    ctx.drawImage(overlayCanvas, 0, 0);
  }
}

worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  const msg = e.data;
  if (msg.kind === 'decode-ok') {
    console.log(`[decode] ${msg.filename}`, msg.meta, msg.stats, {
      thresholdValue: msg.thresholdValue,
      componentCount: msg.componentCount,
      angleDeg: msg.angleDeg,
      angleMethod: msg.angleMethod,
      crop: msg.crop,
    });
    output.textContent = JSON.stringify(
      {
        meta: msg.meta,
        stats: msg.stats,
        thresholdValue: msg.thresholdValue,
        componentCount: msg.componentCount,
        angleDeg: msg.angleDeg,
        angleMethod: msg.angleMethod,
        crop: msg.crop,
        rotatedW: msg.rotatedW,
        rotatedH: msg.rotatedH,
      },
      null,
      2,
    );
    lastMsg = msg;
    render();
  } else {
    console.error(`[decode] ${msg.filename}: ${msg.message}`);
    output.textContent = `Error: ${msg.message}`;
    lastMsg = null;
  }
};

maskToggle.addEventListener('change', render);

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  file.arrayBuffer().then((buffer) => {
    const req: WorkerRequest = { kind: 'decode', filename: file.name, buffer };
    worker.postMessage(req, [buffer]);
  });
});
