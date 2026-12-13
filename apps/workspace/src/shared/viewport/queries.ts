/**
 * Below this width the four-track shell does not fit: rail, default tree,
 * minimum editor and default inspector add up to 856px, so a phone in either
 * orientation and a tablet held upright all overflow. Compact mode replaces
 * the rail with a tab bar and moves both side panels into sheets that overlay
 * the editor.
 */
export const COMPACT_VIEWPORT_QUERY = "(max-width: 899px)";

export const COARSE_POINTER_QUERY = "(pointer: coarse)";

/**
 * @name hasCoarsePointer
 * @description Whether the primary pointer is a finger. Keyboard-first
 * features such as Vim and shortcut hints stay out of the way on such a
 * device. Reports `false` wherever `matchMedia` is unavailable.
 *
 * @example
 * if (hasCoarsePointer()) return;
 */
export function hasCoarsePointer(): boolean {
  return typeof matchMedia === "function" && matchMedia(COARSE_POINTER_QUERY).matches;
}

/**
 * @name prefersReducedMotion
 * @description Whether the system asks for less motion. Reports `false`
 * wherever `matchMedia` is unavailable.
 *
 * @example
 * if (prefersReducedMotion()) fade();
 */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
