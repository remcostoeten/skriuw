export const SAVE_DEBOUNCE_MS = 500;

/** Animation frames stop in a hidden window, so a deferred save also has a plain timeout. */
const AFTER_PAINT_FALLBACK_MS = 100;

/**
 * A save that loses the revision race merges against the winner and tries
 * again; after this many losses the sequencer records the failure so the user
 * gets the retry banner instead of a silent loop.
 */
export const SAVE_CONFLICT_RETRIES = 3;

/** Carries the revision a rejected save attempted, for the conflict retry. */
export class SaveAttemptError extends Error {
  constructor(
    override readonly cause: unknown,
    readonly expectedRevision: number,
  ) {
    super("save attempt rejected");
  }
}

export function afterNextPaint(callback: () => void): () => void {
  let frame: number | null = null;
  let timeout: number | null = null;
  function cancel() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    if (timeout !== null) window.clearTimeout(timeout);
    frame = null;
    timeout = null;
  }
  function run() {
    cancel();
    callback();
  }
  frame = window.requestAnimationFrame(() => {
    frame = null;
    if (timeout !== null) window.clearTimeout(timeout);
    timeout = window.setTimeout(run, 0);
  });
  timeout = window.setTimeout(run, AFTER_PAINT_FALLBACK_MS);
  return cancel;
}
