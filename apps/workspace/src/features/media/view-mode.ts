export const MEDIA_VIEW_MODES = ["wall", "desk", "context"] as const;

export type MediaViewMode = (typeof MEDIA_VIEW_MODES)[number];

const STORAGE_KEY = "skriuw.media-view";
const modeListeners = new Set<() => void>();
const addListeners = new Set<() => void>();
let mode: MediaViewMode | null = null;

function readStoredMode(): MediaViewMode {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return MEDIA_VIEW_MODES.find((candidate) => candidate === stored) ?? "wall";
  } catch {
    return "wall";
  }
}

/**
 * @name mediaViewMode
 * @description The media page view last chosen on this device. Falls back to
 * the wall when nothing is stored or storage is unavailable.
 *
 * @example
 * const mode = useSyncExternalStore(subscribeMediaViewMode, mediaViewMode);
 */
export function mediaViewMode(): MediaViewMode {
  mode ??= readStoredMode();
  return mode;
}

/**
 * @name setMediaViewMode
 * @description Switches the media page to a view and remembers it on this
 * device.
 *
 * @example
 * setMediaViewMode("desk");
 */
export function setMediaViewMode(next: MediaViewMode): void {
  if (mediaViewMode() === next) return;
  mode = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch (error) {
    console.error("media view could not be remembered", error);
  }
  for (const listener of modeListeners) listener();
}

/**
 * @name subscribeMediaViewMode
 * @description Calls a listener whenever the media page view changes. Returns
 * the function that removes it.
 *
 * @example
 * const unsubscribe = subscribeMediaViewMode(render);
 */
export function subscribeMediaViewMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
}

/**
 * @name requestMediaAdd
 * @description Asks the open media page to show its file picker. Must run
 * inside the key press or click, because browsers only open a picker then.
 *
 * @example
 * requestMediaAdd();
 */
export function requestMediaAdd(): void {
  for (const listener of addListeners) listener();
}

/**
 * @name subscribeMediaAdd
 * @description Calls a listener when the add-media action fires. Returns the
 * function that removes it.
 *
 * @example
 * useEffect(() => subscribeMediaAdd(() => inputRef.current?.click()), []);
 */
export function subscribeMediaAdd(listener: () => void): () => void {
  addListeners.add(listener);
  return () => addListeners.delete(listener);
}
