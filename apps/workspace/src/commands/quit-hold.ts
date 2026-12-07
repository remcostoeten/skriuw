import { QUIT_HOLD_MS } from "./bindings";

type HoldTarget = Pick<Window, "addEventListener" | "removeEventListener">;

let disarm: (() => void) | null = null;

/**
 * @name armQuitHold
 * @description Starts the hold-to-quit countdown for the key in `event`. Quits
 * after `holdMs` unless any key is released, another key is pressed or the
 * window loses focus first. Auto-repeat presses of the held key keep the
 * running countdown.
 *
 * @example
 * armQuitHold(event, quitApp);
 */
export function armQuitHold(
  event: Pick<KeyboardEvent, "code">,
  quit: () => void,
  target: HoldTarget = window,
  holdMs: number = QUIT_HOLD_MS,
): void {
  if (disarm !== null) {
    return;
  }
  const heldCode = event.code;
  const timer = setTimeout(() => {
    cancelQuitHold();
    quit();
  }, holdMs);
  function handleKeyDown(next: KeyboardEvent): void {
    if (next.code !== heldCode) {
      cancelQuitHold();
    }
  }
  target.addEventListener("keyup", cancelQuitHold);
  target.addEventListener("keydown", handleKeyDown as EventListener);
  target.addEventListener("blur", cancelQuitHold);
  disarm = () => {
    clearTimeout(timer);
    target.removeEventListener("keyup", cancelQuitHold);
    target.removeEventListener("keydown", handleKeyDown as EventListener);
    target.removeEventListener("blur", cancelQuitHold);
  };
}

/**
 * @name cancelQuitHold
 * @description Stops a running hold-to-quit countdown. Safe to call when none runs.
 *
 * @example
 * useEffect(() => cancelQuitHold, []);
 */
export function cancelQuitHold(): void {
  const stop = disarm;
  disarm = null;
  stop?.();
}
