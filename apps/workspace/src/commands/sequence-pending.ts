import { SEQUENCE_TIMEOUT_MS, isKeySequence } from "./bindings";
import { SHORTCUT_DEFINITIONS } from "./definitions";

type Press = { key: string; at: number };

let previous: Press | null = null;
let latest: Press | null = null;

function firstSteps(): ReadonlySet<string> {
  const steps = new Set<string>();
  for (const definition of SHORTCUT_DEFINITIONS) {
    for (const keys of [definition.keys, definition.secondaryKeys].flat()) {
      if (typeof keys === "string" && isKeySequence(keys)) {
        steps.add(keys.split(" then ")[0]!.trim().toLowerCase());
      }
    }
  }
  return steps;
}

const FIRST_STEPS = firstSteps();

/**
 * @name notePress
 * @description Records one key press for `sequenceKeyPending`. Modified
 * presses never start a sequence.
 * @example notePress({ key: "g", altKey: false, ctrlKey: false, metaKey: false }, Date.now());
 */
export function notePress(
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">,
  at: number,
): void {
  const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
  previous = latest;
  latest = { key: plain ? event.key.toLowerCase() : "", at };
}

/**
 * @name sequenceKeyPending
 * @description True when the press being handled follows the first key of a
 * sequence such as `g then m`. The shortcut package fires a plain `m` binding
 * on that press too, so plain-key handlers skip it. A run from the palette or
 * a click follows Enter or no key at all, and is never skipped.
 * @example if (sequenceKeyPending()) return;
 */
export function sequenceKeyPending(): boolean {
  return (
    previous !== null &&
    latest !== null &&
    latest.key.length === 1 &&
    FIRST_STEPS.has(previous.key) &&
    latest.at - previous.at <= SEQUENCE_TIMEOUT_MS
  );
}

/**
 * @name trackSequencePresses
 * @description Listens to key presses before any shortcut handler. Returns
 * the function that stops listening.
 * @example useEffect(() => trackSequencePresses(window), []);
 */
export function trackSequencePresses(target: Window): () => void {
  function track(event: KeyboardEvent): void {
    if (!event.repeat) notePress(event, Date.now());
  }
  target.addEventListener("keydown", track, true);
  return () => target.removeEventListener("keydown", track, true);
}
