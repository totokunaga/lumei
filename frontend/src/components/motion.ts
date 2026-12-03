import {
  Easing,
  FadeInDown,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
} from 'react-native-reanimated';

// Lumei's motion eases to a stop and never overshoots: no springs, so nothing
// bounces. Every animation follows Reduce Motion (ReduceMotion.System).

/** The easing of every animation: fast at first, settling gently. */
export const EASE_OUT = Easing.out(Easing.cubic);

/**
 * Builds a block's entrance: it rises a little into place while fading in.
 * With Reduce Motion on, it only fades.
 * @param delay Milliseconds to wait first, to stagger blocks one after another.
 * @returns A Reanimated `entering` animation.
 */
export const riseIn = (delay = 0) =>
  FadeInDown.duration(300).easing(EASE_OUT).delay(delay).reduceMotion(ReduceMotion.System);

/** Moves list rows to their new place when a row is added or removed. */
export const listLayout = LinearTransition.duration(250)
  .easing(EASE_OUT)
  .reduceMotion(ReduceMotion.System);

/** The easing of camera moves, which travel far: slow to start and to stop. */
export const EASE_IN_OUT = Easing.inOut(Easing.cubic);

/**
 * Reads whether the user has asked the system to reduce motion, as
 * Reanimated's `useReducedMotion` does. Tests replace it (see test/setup.ts).
 * @returns True if animations should be replaced by an immediate change.
 */
export const useReduceMotion = (): boolean => useReducedMotion();

/** A progress ring's first fill, from empty, slow enough to read as filling up. */
export const ringFillIn = { duration: 1500, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

/** A progress ring's move to a new share once shown. */
export const ringMove = { duration: 400, easing: EASE_IN_OUT, reduceMotion: ReduceMotion.System };

/** A progress ring's fade to a new color as it fills past a band, gradual rather than a flash. */
export const ringTint = { duration: 600, easing: EASE_IN_OUT, reduceMotion: ReduceMotion.System };

/** One radar ring around a progress ring's dot, as on the chart: it grows and fades, eased, never bouncing. */
export const ringPing = { duration: 1600, easing: EASE_OUT };
