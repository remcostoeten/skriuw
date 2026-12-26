const EASE_IN_OUT = [0.77, 0, 0.175, 1] as [number, number, number, number];

const EASE_OUT = [0.23, 1, 0.32, 1] as [number, number, number, number];

export const UTILITY_SEARCH_WIDTH = 380;

export const UTILITY_JUMP_WIDTH = 196;

export const UTILITY_MORPH_TRANSITION = { duration: 0.22, ease: EASE_IN_OUT };

/**
 * The outgoing panel leaves faster than the incoming one arrives, and the
 * arrival is held back until the box has started resizing. Without that gap
 * the crossfade lands inside the morph and the swap reads as instant.
 */
export const UTILITY_SWAP_ENTER = {
  opacity: 1,
  filter: "blur(0px)",
  transition: { duration: 0.18, delay: 0.06, ease: EASE_OUT },
};

export const UTILITY_SWAP_EXIT = {
  opacity: 0,
  filter: "blur(6px)",
  transition: { duration: 0.1, ease: EASE_OUT },
};

export const UTILITY_SWAP_INITIAL = { opacity: 0, filter: "blur(6px)" };
