import UTIF from 'utif';
import type { IFD } from 'utif';
import type { BlotData } from '../types';
import { makeBlotData } from '../types';

export type SourceMeta = {
  filename: string;
  sha256: string;
  bitsPerSample: number;
  photometric: number;
  gelLinearized: boolean;
  width: number;
  height: number;
};

export type DecodeResult = { blot: BlotData; meta: SourceMeta };

function tagNumbers(ifd: IFD, tag: number): number[] | undefined {
  const v = ifd[`t${tag}`];
  return Array.isArray(v) ? (v as number[]) : undefined;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function decodeTiff(buffer: ArrayBuffer, filename: string): Promise<DecodeResult> {
  const ifds = UTIF.decode(buffer);
  if (ifds.length === 0) throw new Error(`${filename}: no image found in TIFF`);
  const ifd = ifds[0];
  UTIF.decodeImage(buffer, ifd, ifds);

  const bitsArr = tagNumbers(ifd, 258);
  const bitsPerSample = bitsArr && bitsArr.length > 0 ? Math.min(...bitsArr) : 1;
  if (bitsPerSample !== 8 && bitsPerSample !== 16 && bitsPerSample !== 32) {
    throw new Error(
      `${filename}: unsupported BitsPerSample ${bitsPerSample} (tag 258); expected 8, 16, or 32`,
    );
  }

  const photoArr = tagNumbers(ifd, 262);
  if (!photoArr || photoArr.length === 0) {
    throw new Error(`${filename}: missing PhotometricInterpretation (tag 262); cannot derive invert default`);
  }
  const photometric = photoArr[0];
  if (photometric !== 0 && photometric !== 1) {
    throw new Error(`${filename}: unsupported PhotometricInterpretation ${photometric} (tag 262); expected 0 or 1`);
  }

  const sppArr = tagNumbers(ifd, 277);
  const samplesPerPixel = sppArr && sppArr.length > 0 ? sppArr[0] : 1;
  if (samplesPerPixel !== 1 && samplesPerPixel !== 3) {
    throw new Error(`${filename}: unsupported SamplesPerPixel ${samplesPerPixel} (tag 277); expected 1 or 3`);
  }
  if (samplesPerPixel === 3) {
    console.warn(`${filename}: SamplesPerPixel=3, taking luminance`);
  }

  const width = ifd.width;
  const height = ifd.height;
  const n = width * height;
  const raw = ifd.data;
  const bytesPerSample = bitsPerSample / 8;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

  // utif normalizes 16-bit samples to little-endian in-place during decode
  // regardless of file byte order; 8-bit has no endianness; 32-bit follows ifd.isLE.
  function readSample(byteOffset: number): number {
    if (bitsPerSample === 8) return raw[byteOffset];
    if (bitsPerSample === 16) return view.getUint16(byteOffset, true);
    return view.getUint32(byteOffset, ifd.isLE);
  }

  const maxVal = 2 ** bitsPerSample - 1;
  const normalized = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const base = i * samplesPerPixel * bytesPerSample;
    let raw16: number;
    if (samplesPerPixel === 1) {
      raw16 = readSample(base);
    } else {
      const r = readSample(base);
      const g = readSample(base + bytesPerSample);
      const b = readSample(base + 2 * bytesPerSample);
      raw16 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    normalized[i] = raw16 / maxVal;
  }

  // Amersham/Typhoon .gel: MD_FileTag (33445) marks the format, MD_ScalePixel (33446,
  // RATIONAL) gives the linear-intensity scale. Stored data is sqrt(intensity); must
  // linearize before any thresholding downstream, else intensities lie.
  const scaleArr = tagNumbers(ifd, 33446);
  const gelLinearized = scaleArr !== undefined && scaleArr.length > 0;
  let data = normalized;
  if (gelLinearized) {
    const scale = scaleArr[0];
    data = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      data[i] = normalized[i] * normalized[i] * scale;
    }
  }

  const meta: SourceMeta = {
    filename,
    sha256: await sha256Hex(buffer),
    bitsPerSample,
    photometric,
    gelLinearized,
    width,
    height,
  };

  return { blot: makeBlotData(data, width, height), meta };
}

export function logDecodeStats(result: DecodeResult): void {
  const { blot, meta } = result;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < blot.data.length; i++) {
    const v = blot.data[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const mean = sum / blot.data.length;
  console.log(`[decode] ${meta.filename}`, {
    ...meta,
    min: min.toFixed(6),
    max: max.toFixed(6),
    mean: mean.toFixed(6),
  });
}
