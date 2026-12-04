// Today's numbers as home shows them across a visit to another screen: held
// while it is away, then moved to where they can be seen (BR-DSH-04).
import { useEffect, useRef, useState } from 'react';

import type { TodayStatus } from '@/domain/calculations';
import { takeExpenseAdded } from '@/lib/expense-added';
import { useScreenFocused } from '@/lib/use-screen-focused';

import { useReduceMotion } from './motion';

/**
 * How long home waits, back from recording an expense, before today's card
 * takes it in: the sheet closes and the list scrolls up first, in milliseconds.
 */
const TAKE_IN_DELAY = 400;

/**
 * Holds today's numbers as they stood when the screen was left, until it is
 * back in front, so a change made meanwhile counts and moves where it can be
 * seen. Back from recording an expense, it calls `onTakeIn` first, e.g. to
 * scroll up to today's card, and holds the numbers a moment longer while
 * that happens; with Reduce Motion on, it releases them at once.
 * @param onTakeIn Called on coming back from recording an expense.
 * @returns The numbers to show: those held while held, otherwise `status`.
 */
export const useHeldStatus = (
  status: TodayStatus | null,
  onTakeIn: () => void,
): TodayStatus | null => {
  const reduceMotion = useReduceMotion();
  const [held, setHeld] = useState<TodayStatus | null>(null);
  const latest = useRef({ status, onTakeIn });
  useEffect(() => {
    latest.current = { status, onTakeIn };
  });
  const focused = useScreenFocused();
  useEffect(() => {
    if (!focused) {
      setHeld(latest.current.status);
      return;
    }
    let release: ReturnType<typeof setTimeout> | undefined;
    const takingIn = takeExpenseAdded();
    if (takingIn) {
      latest.current.onTakeIn();
    }
    if (reduceMotion || !takingIn) {
      setHeld(null);
    } else {
      release = setTimeout(() => setHeld(null), TAKE_IN_DELAY);
    }
    return () => clearTimeout(release);
  }, [focused, reduceMotion]);
  return held ?? status;
};
