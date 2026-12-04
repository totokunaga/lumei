// The status card in view, as a thin bar that floats at the top of home once
// the cards have scrolled away (BR-DSH-08).
import { useCallback, useRef, useState } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Minor } from '@/domain/money';

import { CardPager } from './card-pager';
import { EASE_OUT } from './motion';
import { CompactStatusBar } from './status-card';
import { type CurrentNumbers, STATUS_CARDS, StatusCardFor, statusCardUse } from './status-cards';

/** The floating bar's gap below the safe area, and about its height, in points (BR-DSH-08). */
const FLOAT_TOP = 8;
const FLOAT_HEIGHT = 56;

/** How the floating bar comes and goes: a short eased slide and fade, no bounce. */
const floatIn = FadeInDown.duration(200).easing(EASE_OUT);
const floatOut = FadeOutUp.duration(150).easing(EASE_OUT);

/**
 * Follows whether home's status cards have scrolled up under the floating
 * bar, which then shows (BR-DSH-08).
 * @param headerTop How far below the safe area the list's header starts, in points.
 * @returns Whether the bar floats, the cards' layout handler, which measures
 *   where they end in the header, and the list's scroll handler.
 */
export const useFloatingBar = (headerTop: number) => {
  // Where the cards end in the header; null until they are laid out.
  const cardsBottom = useRef<number | null>(null);
  const [floating, setFloating] = useState(false);
  const onCardsLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    cardsBottom.current = y + height;
  }, []);
  // The bar shows once the cards' bottom passes under it.
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const bottom = cardsBottom.current;
      setFloating(
        bottom !== null &&
          event.nativeEvent.contentOffset.y > headerTop + bottom - FLOAT_TOP - FLOAT_HEIGHT,
      );
    },
    [headerTop],
  );
  return { floating, onCardsLayout, onScroll };
};

/**
 * Renders the status card in view as a thin bar floating at the top
 * (BR-DSH-08): one glass pill, tinted as that card, sliding and fading in
 * and out. It swipes between the cards as they do, kept on the same one; the
 * cards' dots stand in for its own. Tapping it calls `onPress`, e.g. to
 * scroll back up to the cards.
 */
export function FloatingStatusBar({
  numbers,
  money,
  card,
  onCardChange,
  onPress,
}: {
  numbers: CurrentNumbers;
  money: (amount: Minor) => string;
  /** The card in view, as its index in `STATUS_CARDS`. */
  card: number;
  onCardChange: (card: number) => void;
  onPress: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      entering={floatIn}
      exiting={floatOut}
      style={{ top: insets.top + FLOAT_TOP }}
      // Clipped to the pill, so the other cards show only while it is swiped.
      className="absolute left-6 right-6 overflow-hidden rounded-full"
    >
      <CompactStatusBar use={statusCardUse(STATUS_CARDS[card], numbers)} onPress={onPress}>
        <CardPager
          height="tallest"
          dots={false}
          page={card}
          onChange={onCardChange}
          pages={STATUS_CARDS.map((kind) => ({
            key: kind,
            label: kind,
            card: (
              <StatusCardFor
                kind={kind}
                numbers={numbers}
                money={money}
                compact
                active={STATUS_CARDS[card] === kind}
              />
            ),
          }))}
        />
      </CompactStatusBar>
    </Animated.View>
  );
}
