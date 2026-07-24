// Independent PNG-16 reader for round-trip tests — uses Node's built-in
// zlib (not pako, which the encoder uses) so a real bug in either the
// encoder's deflate or its chunk framing can't cancel itself out silently.
import { inflateSync } from 'node:zlib';

export function decodePng16Gray(bytes: Uint8Array): { data: Uint16Array; w: number; h: number } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8; // skip signature
  let w = 0;
  let h = 0;
  const idatParts: Uint8Array[] = [];

  while (offset < bytes.length) {
    const len = dv.getUint32(offset);
    const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    if (type === 'IHDR') {
      w = dv.getUint32(dataStart);
      h = dv.getUint32(dataStart + 4);
      const bitDepth = bytes[dataStart + 8];
      const colorType = bytes[dataStart + 9];
      if (bitDepth !== 16 || colorType !== 0) throw new Error(`unexpected IHDR: bitDepth=${bitDepth} colorType=${colorType}`);
    } else if (type === 'IDAT') {
      idatParts.push(bytes.subarray(dataStart, dataStart + len));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataStart + len + 4; // skip CRC
  }

  const totalLen = idatParts.reduce((s, p) => s + p.length, 0);
  const idat = new Uint8Array(totalLen);
  let o = 0;
  for (const p of idatParts) {
    idat.set(p, o);
    o += p.length;
  }
  const raw = inflateSync(idat);

  const stride = 1 + w * 2;
  const data = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * stride;
    if (raw[rowOff] !== 0) throw new Error(`unsupported PNG filter byte ${raw[rowOff]} on row ${y}`);
    for (let x = 0; x < w; x++) {
      data[y * w + x] = (raw[rowOff + 1 + x * 2] << 8) | raw[rowOff + 2 + x * 2];
    }
  }

  return { data, w, h };
}
