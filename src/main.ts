import type { WorkerRequest, WorkerResponse } from './worker';

const fileInput = document.getElementById('file-input') as HTMLInputElement;
const output = document.getElementById('output') as HTMLPreElement;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  const msg = e.data;
  if (msg.kind === 'decode-ok') {
    console.log(`[decode] ${msg.filename}`, msg.meta, msg.stats);
    output.textContent = JSON.stringify({ meta: msg.meta, stats: msg.stats }, null, 2);
  } else {
    console.error(`[decode] ${msg.filename}: ${msg.message}`);
    output.textContent = `Error: ${msg.message}`;
  }
};

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  file.arrayBuffer().then((buffer) => {
    const req: WorkerRequest = { kind: 'decode', filename: file.name, buffer };
    worker.postMessage(req, [buffer]);
  });
});
