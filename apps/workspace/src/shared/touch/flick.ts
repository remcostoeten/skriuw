export type DragSample = {
  position: number;
  time: number;
};

export const FLICK_WINDOW_MS = 100;
export const FLICK_VELOCITY = 0.5;
export const FLICK_MIN_PX = 24;

/**
 * @name addDragSample
 * @description Appends a pointer position to a drag and drops samples older
 * than the flick window, so a finger that rests before lifting has no speed.
 *
 * @example
 * samples = addDragSample(samples, event.clientY, event.timeStamp);
 */
export function addDragSample(
  samples: readonly DragSample[],
  position: number,
  time: number,
): DragSample[] {
  return [...samples.filter((sample) => time - sample.time <= FLICK_WINDOW_MS), { position, time }];
}

/**
 * @name dragVelocity
 * @description Signed speed in pixels per millisecond across the kept samples.
 *
 * @example
 * const velocity = dragVelocity(samples);
 */
export function dragVelocity(samples: readonly DragSample[]): number {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last.time <= first.time) {
    return 0;
  }
  return (last.position - first.position) / (last.time - first.time);
}

/**
 * @name isFlick
 * @description Whether a release counts as a flick. Distance and velocity are
 * both measured toward the edge the surface leaves by.
 *
 * @example
 * if (isFlick(40, 0.8)) close();
 */
export function isFlick(distance: number, velocity: number): boolean {
  return distance >= FLICK_MIN_PX && velocity >= FLICK_VELOCITY;
}
