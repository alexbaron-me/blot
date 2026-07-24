// Minimal hand-rolled uncompressed little-endian TIFF writer, for building test
// fixtures with exact tag control (including private tags 33445/33446 that utif's
// own encoder rejects). Not part of the app — test-only.

type TagValue =
  | { type: 3; values: number[] } // SHORT
  | { type: 4; values: number[] } // LONG
  | { type: 5; values: Array<[number, number]> } // RATIONAL (numerator, denominator)
  | { type: 2; text: string }; // ASCII

function encodeTagBytes(v: TagValue): { count: number; bytes: Uint8Array } {
  if (v.type === 2) {
    const s = v.text + '\0';
    return { count: s.length, bytes: new TextEncoder().encode(s) };
  }
  if (v.type === 5) {
    const bytes = new Uint8Array(v.values.length * 8);
    const dv = new DataView(bytes.buffer);
    v.values.forEach(([num, den], i) => {
      dv.setUint32(i * 8, num, true);
      dv.setUint32(i * 8 + 4, den, true);
    });
    return { count: v.values.length, bytes };
  }
  const size = v.type === 3 ? 2 : 4;
  const bytes = new Uint8Array(v.values.length * size);
  const dv = new DataView(bytes.buffer);
  v.values.forEach((val, i) => {
    if (v.type === 3) dv.setUint16(i * 2, val, true);
    else dv.setUint32(i * 4, val, true);
  });
  return { count: v.values.length, bytes };
}

export function buildTiff(opts: {
  width: number;
  height: number;
  bitsPerSample: number;
  /** Value written into tag 258, if it must differ from the actual encoded sample width. */
  bitsPerSampleTag?: number;
  samplesPerPixel?: number;
  photometric: number;
  pixels: number[]; // raw sample values, row-major, sample-interleaved
  extraTags?: Array<{ tag: number; value: TagValue }>;
}): ArrayBuffer {
  const spp = opts.samplesPerPixel ?? 1;
  const bytesPerSample = opts.bitsPerSample / 8;
  const pixelBytes = new Uint8Array(opts.pixels.length * bytesPerSample);
  const pdv = new DataView(pixelBytes.buffer);
  opts.pixels.forEach((val, i) => {
    if (opts.bitsPerSample === 8) pixelBytes[i] = val;
    else if (opts.bitsPerSample === 16) pdv.setUint16(i * 2, val, true);
    else pdv.setUint32(i * 4, val, true);
  });

  const tags: Array<{ tag: number; type: number; count: number; bytes: Uint8Array }> = [];
  const addTag = (tag: number, value: TagValue) => {
    const { count, bytes } = encodeTagBytes(value);
    tags.push({ tag, type: value.type, count, bytes });
  };

  addTag(256, { type: 4, values: [opts.width] });
  addTag(257, { type: 4, values: [opts.height] });
  addTag(258, { type: 3, values: Array(spp).fill(opts.bitsPerSampleTag ?? opts.bitsPerSample) });
  addTag(259, { type: 3, values: [1] }); // compression: none
  addTag(262, { type: 3, values: [opts.photometric] });
  addTag(273, { type: 4, values: [0] }); // strip offset, patched below
  addTag(277, { type: 3, values: [spp] });
  addTag(278, { type: 4, values: [opts.height] });
  addTag(279, { type: 4, values: [pixelBytes.length] });
  for (const extra of opts.extraTags ?? []) addTag(extra.tag, extra.value);

  tags.sort((a, b) => a.tag - b.tag);
  const stripOffsetIndex = tags.findIndex((t) => t.tag === 273);

  const n = tags.length;
  const ifdStart = 8;
  const ifdSize = 2 + 12 * n + 4;
  const externalStart = ifdStart + ifdSize + ((ifdStart + ifdSize) % 2);

  const externalOffsets: number[] = [];
  let cursor = externalStart;
  for (const t of tags) {
    if (t.bytes.length > 4) {
      externalOffsets.push(cursor);
      cursor += t.bytes.length + (t.bytes.length % 2);
    } else {
      externalOffsets.push(-1);
    }
  }
  const pixelDataOffset = cursor;
  cursor += pixelBytes.length;

  const buf = new ArrayBuffer(cursor);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  view.setUint8(0, 0x49);
  view.setUint8(1, 0x49); // "II" little-endian
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdStart, true);

  view.setUint16(ifdStart, n, true);
  let entryOff = ifdStart + 2;
  for (let i = 0; i < n; i++) {
    const t = tags[i];
    view.setUint16(entryOff, t.tag, true);
    view.setUint16(entryOff + 2, t.type, true);
    view.setUint32(entryOff + 4, t.count, true);
    if (t.bytes.length > 4) {
      view.setUint32(entryOff + 8, externalOffsets[i], true);
      bytes.set(t.bytes, externalOffsets[i]);
    } else {
      bytes.set(t.bytes, entryOff + 8);
    }
    entryOff += 12;
  }
  view.setUint32(ifdStart + 2 + 12 * n, 0, true); // next IFD offset = none

  bytes.set(pixelBytes, pixelDataOffset);

  const stripEntryOff = ifdStart + 2 + 12 * stripOffsetIndex;
  view.setUint32(stripEntryOff + 8, pixelDataOffset, true);

  return buf;
}
