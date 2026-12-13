import { isFlick } from "@/shared/touch/flick";

export const PULL_CLOSE_PX = 96;

/** Downward travel the dialog shows while pulled; a pull upward stays put. */
export function pullOffset(dy: number): number {
  return Math.max(0, dy);
}

export function pullCloses(dy: number, velocity = 0): boolean {
  const offset = pullOffset(dy);
  return offset >= PULL_CLOSE_PX || isFlick(offset, velocity);
}
