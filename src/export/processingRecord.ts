import type { SourceMeta } from '../decode/decode';
import type { Operation } from './pipeline';

export type ProcessingRecord = {
  source: { filename: string; sha256: string; bits: number; photometric: number; gelLinearized: boolean };
  operations: Operation[];
  notEdited: string[];
  tool: string;
  timestamp: string;
};

const NOT_EDITED = ['brightness', 'contrast', 'gamma', 'background', 'smoothing'];

/**
 * Cropping and rotation are disclosable manipulations under most journal
 * policies — this record ships alongside every export, not as an optional
 * add-on. See SPEC.md Integrity section.
 */
export function buildProcessingRecord(meta: SourceMeta, operations: Operation[], toolVersion: string): ProcessingRecord {
  return {
    source: {
      filename: meta.filename,
      sha256: meta.sha256,
      bits: meta.bitsPerSample,
      photometric: meta.photometric,
      gelLinearized: meta.gelLinearized,
    },
    operations,
    notEdited: NOT_EDITED,
    tool: `blot-cleanup v${toolVersion}`,
    timestamp: new Date().toISOString(),
  };
}
