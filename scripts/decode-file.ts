import { readFile } from 'node:fs/promises';
import { decodeTiff, logDecodeStats } from '../src/decode/decode';

const path = process.argv[2];
if (!path) {
  console.error('usage: tsx scripts/decode-file.ts <path-to-tiff-or-gel>');
  process.exit(1);
}

const buf = await readFile(path);
const result = await decodeTiff(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), path);
logDecodeStats(result);
