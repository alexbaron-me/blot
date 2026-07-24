import type { Rect } from './types';
import type { ThresholdMethod } from './analysis/threshold';

export type State = {
  invert: boolean; // default from tag 262
  thresholdMethod: ThresholdMethod;
  thresholdManual: number;
  bgSubtract: boolean; // default false; not yet wired to a control
  angleDeg: number;
  angleAuto: boolean;
  padding: number; // fraction, default 0.05
  crop: Rect;
  showMask: boolean;
  /**
   * Not part of the spec's State shape, but required to satisfy it: "user
   * must always be able to override detection" applies to crop, not just
   * angle. Without this, the next unrelated slider tweak would silently
   * discard a manual crop edit on the next full re-derive.
   */
  cropManuallyEdited: boolean;
};

export function makeInitialState(photometric: number): State {
  return {
    invert: photometric === 0,
    thresholdMethod: 'triangle',
    thresholdManual: 0.5,
    bgSubtract: false,
    angleDeg: 0,
    angleAuto: true,
    padding: 0.05,
    crop: { x: 0, y: 0, w: 0, h: 0 },
    showMask: true,
    cropManuallyEdited: false,
  };
}

export class UndoStack {
  private stack: State[] = [];
  private index = -1;

  push(state: State): void {
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(state);
    this.index = this.stack.length - 1;
  }

  canUndo(): boolean {
    return this.index > 0;
  }

  canRedo(): boolean {
    return this.index < this.stack.length - 1;
  }

  undo(): State | null {
    if (!this.canUndo()) return null;
    this.index--;
    return this.stack[this.index];
  }

  redo(): State | null {
    if (!this.canRedo()) return null;
    this.index++;
    return this.stack[this.index];
  }

  current(): State | null {
    return this.index >= 0 ? this.stack[this.index] : null;
  }
}
