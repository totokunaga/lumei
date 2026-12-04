import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { EASE_OUT, useReduceMotion } from './motion';

/** How far a row slides in from, in points. */
const SLIDE = 24;

const timing = { duration: 250, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

/** The switch the rows follow: how far it has run, 0–1, and which side the new rows come from. */
interface ListSwitch {
  progress: SharedValue<number>;
  /** 1 to come in from the right, -1 from the left. */
  side: SharedValue<number>;
}

const ListSwitchContext = createContext<ListSwitch | null>(null);

/**
 * Follows which of a few lists is shown, e.g. home's expenses or income, and
 * runs a switch each time it changes, for `SwitchingRow`s to follow. The new
 * rows come in from the side of the newly chosen list in `order`, as the
 * toggle above them reads, e.g. from the right for income, after expenses.
 * @param shown The list shown now.
 * @param order Every list, as the toggle orders them.
 * @returns The switch, for `ListSwitchProvider`; the same object every
 *   render, so the rows following it don't render again with the list.
 */
export function useListSwitch<T>(shown: T, order: readonly T[]): ListSwitch {
  const progress = useSharedValue(1);
  const side = useSharedValue(1);
  const previous = useRef(shown);
  useEffect(() => {
    if (previous.current === shown) {
      return;
    }
    side.set(order.indexOf(shown) > order.indexOf(previous.current) ? 1 : -1);
    previous.current = shown;
    progress.set(0);
    progress.set(withTiming(1, timing));
  }, [shown, order, progress, side]);
  return useMemo(() => ({ progress, side }), [progress, side]);
}

/** Lets the `SwitchingRow`s inside follow `value`, from `useListSwitch`. */
export const ListSwitchProvider = ListSwitchContext.Provider;

/**
 * Renders a list row that, when the list switches (`useListSwitch`), fades in
 * while sliding a little from the new list's side, easing to a stop. With
 * Reduce Motion on, it only fades. Outside a `ListSwitchProvider`, it is
 * plain.
 */
export function SwitchingRow({ children }: { children: ReactNode }) {
  const listSwitch = useContext(ListSwitchContext);
  const reduceMotion = useReduceMotion();
  const fallback = useSharedValue(1);
  const progress = listSwitch?.progress ?? fallback;
  const side = listSwitch?.side ?? fallback;
  const style = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateX: reduceMotion ? 0 : (1 - progress.get()) * SLIDE * side.get() }],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
