import pako from 'pako';
import type { BlotData } from '../types';
import { crc32 } from './crc32';

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + 4);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/**
 * 16-bit greyscale PNG, hand-rolled — Canvas cannot write 16-bit. Better
 * supported by ImageJ/Fiji than a re-encoded TIFF would be, which is where
 * this output goes.
 */
export function encodePng16(blot: BlotData): Uint8Array {
  const { w, h, data } = blot;

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, w);
  idv.setUint32(4, h);
  ihdr[8] = 16; // bit depth
  ihdr[9] = 0; // color type: greyscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = 1 + w * 2;
  const raw = new Uint8Array(h * stride);
  const rdv = new DataView(raw.buffer);
  for (let y = 0; y < h; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter type: none
    for (let x = 0; x < w; x++) {
      let v = data[y * w + x];
      if (v < 0) v = 0;
      else if (v > 1) v = 1;
      rdv.setUint16(rowOff + 1 + x * 2, Math.round(v * 65535), false); // big-endian
    }
  }

  const idat = pako.deflate(raw);

  return concat([SIGNATURE, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
}
