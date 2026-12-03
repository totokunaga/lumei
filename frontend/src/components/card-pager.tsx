import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions, View } from 'react-native';
import Animated, {
  type SharedValue,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { useReduceMotion } from './motion';
import { PressableScale } from './pressable-scale';

/** The space between two cards, in points. */
const GAP = 12;

/** The list's side padding, which the pager scrolls past, edge to edge. */
const SIDE = 24;

/** One card of `CardPager`. */
export interface CardPage {
  key: string;
  /** Names the card for its page dot, e.g. "Chart". */
  label: string;
  card: ReactNode;
}

/** Props of `CardPager`. */
interface CardPagerProps {
  pages: CardPage[];
  /**
   * How tall the cards are: `first`, the first card's height, which a later
   * card fills, scrolling its own content if needed; or `tallest`, the
   * tallest card's, which every card stretches to, e.g. home's status cards.
   * `first` when omitted.
   */
  height?: 'first' | 'tallest';
  /** Scrolls back to the first card each time it changes, e.g. after an expense is added. */
  showFirst?: unknown;
}

/**
 * Renders cards side by side, one at a time, which the user swipes between,
 * e.g. the chart and spending by category on home. It starts on the first;
 * swiping left shows the next, which snaps into place. The cards scroll from
 * the screen's edges and line up with the list's padding. Every card takes
 * the first one's height, which follows the screen's size; a later card fills
 * it, scrolling its own content if needed. With `height="tallest"`, they take
 * the tallest card's instead. Dots under them show which card is in view, and the
 * active one's fill follows the swipe; each dot is a button that shows its
 * card, so screen readers can switch too.
 */
export function CardPager({ pages, height: sizing = 'first', showFirst }: CardPagerProps) {
  const { t } = useTranslation();
  const reduceMotion = useReduceMotion();
  // The screen's width less the list's padding until the pager is laid out.
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width - SIDE * 2);
  const [current, setCurrent] = useState(0);
  // The first card's height, which every card takes.
  const [height, setHeight] = useState<number | null>(null);
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const offset = useSharedValue(0);
  const step = width + GAP;

  const onScroll = useAnimatedScrollHandler((event) => {
    offset.set(event.contentOffset.x);
  });

  const firstShown = useRef(showFirst);
  useEffect(() => {
    if (showFirst !== firstShown.current) {
      firstShown.current = showFirst;
      scroller.current?.scrollTo({ x: 0, animated: !reduceMotion });
      setCurrent(0);
    }
  }, [showFirst, reduceMotion, scroller]);

  /** Shows a card, scrolling to it. */
  const show = (index: number) => {
    scroller.current?.scrollTo({ x: index * step, animated: !reduceMotion });
    setCurrent(index);
  };

  return (
    <View className="gap-3" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Animated.ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={step > 0 ? step : undefined}
        disableIntervalMomentum
        onScroll={onScroll}
        scrollEventThrottle={16}
        onMomentumScrollEnd={(event) =>
          step > 0 && setCurrent(Math.round(event.nativeEvent.contentOffset.x / step))
        }
        style={{ marginHorizontal: -SIDE }}
        contentContainerStyle={{
          paddingHorizontal: SIDE,
          gap: GAP,
          alignItems: sizing === 'tallest' ? 'stretch' : 'flex-start',
        }}
      >
        {pages.map((page, index) =>
          sizing === 'tallest' ? (
            <View key={page.key} style={{ width }}>
              {page.card}
            </View>
          ) : index === 0 ? (
            // The first card sets the height, so it is laid out at its own.
            <View
              key={page.key}
              style={{ width }}
              onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
            >
              {page.card}
            </View>
          ) : (
            // The others fill that height; until it is known they are out of view, so none shows.
            <View key={page.key} style={{ width, height: height ?? 0 }} className="overflow-hidden">
              {page.card}
            </View>
          ),
        )}
      </Animated.ScrollView>
      {/* Tabs, each a 44-point-tall target around its small dot (BR-NFR-07). */}
      <View accessibilityRole="tablist" className="flex-row justify-center">
        {pages.map((page, index) => (
          <PressableScale
            key={page.key}
            accessibilityRole="tab"
            accessibilityLabel={t('home.showCard', { card: page.label })}
            accessibilityState={{ selected: index === current }}
            onPress={() => show(index)}
            className="-my-3.5 h-11 w-7 items-center justify-center"
          >
            <Dot index={index} offset={offset} step={step} />
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

/** Renders one page dot, filled as its card comes into view. */
function Dot({
  index,
  offset,
  step,
}: {
  index: number;
  offset: SharedValue<number>;
  step: number;
}) {
  const fill = useAnimatedStyle(() => {
    const distance = step > 0 ? Math.abs(offset.get() / step - index) : index;
    return { opacity: 0.25 + 0.75 * Math.max(0, 1 - distance) };
  });
  return (
    <Animated.View style={fill} className="h-2 w-2 rounded-full bg-gray-800 dark:bg-gray-200" />
  );
}
