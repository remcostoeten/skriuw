import { prefersReducedMotion } from "@/shared/viewport/queries";

type Props = {
  transform: string;
  opacity?: number;
  durationMs: number;
  easing: string;
  onDone: () => void;
};

export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
export const EASE_DRAWER = "cubic-bezier(0.32, 0.72, 0, 1)";

const REDUCED_MS = 120;

/**
 * @name leaveFromGesture
 * @description Carries a dragged element on from where the finger let go, then
 * calls `onDone`. Under reduced motion it fades in place instead. The element
 * holds its final frame until the returned animation is cancelled.
 *
 * @example
 * leaveFromGesture(row, {
 *   transform: "translateX(-100%)",
 *   durationMs: 160,
 *   easing: EASE_OUT,
 *   onDone: () => remove(id),
 * });
 */
export function leaveFromGesture(
  element: HTMLElement,
  { transform, opacity = 1, durationMs, easing, onDone }: Props,
): Animation {
  const reduced = prefersReducedMotion();
  const duration = reduced ? REDUCED_MS : durationMs;
  const animation = element.animate(reduced ? { opacity: 0 } : { transform, opacity }, {
    duration,
    easing,
    fill: "forwards",
  });
  window.setTimeout(onDone, duration);
  return animation;
}
