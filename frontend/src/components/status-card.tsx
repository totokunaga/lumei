import { type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, useColorScheme, View } from 'react-native';
import Animated, {
  interpolateColor,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import type { AllowanceUse } from '@/domain/expense';
import type { Minor } from '@/domain/money';

import { CountingText } from './counting-text';
import { type AllowanceLabels, DailyAmounts, DailyRing } from './daily-ring';
import { GlassSurface } from './glass-surface';
import { PressableScale } from './pressable-scale';
import { EASE_OUT } from './motion';

const shift = { duration: 300, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

/**
 * The card's fill for each band of the allowance used (BR-DSH-01): emerald,
 * amber, and red, 50 in light mode and 950 in dark mode.
 */
const FILL = {
  light: ['#ECFDF5', '#FFFBEB', '#FEF2F2'],
  dark: ['#022C22', '#451A03', '#450A0A'],
} as const;

/** The band's place in `FILL`, which the fill eases between. */
const BAND = { low: 0, high: 1, critical: 2 } as const;

/** The hero's color for each band. */
const ACCENT = {
  low: 'text-emerald-700 dark:text-emerald-300',
  high: 'text-amber-700 dark:text-amber-300',
  critical: 'text-red-600 dark:text-red-400',
} as const;

/**
 * The floating bar's tint for each band, as the card's fill (BR-DSH-08): the
 * glass's tint, and the light solid fill used without glass, a little
 * lighter than the card's 50 shade. The fill is opaque: anything behind
 * it, e.g. the chart's text, would show through and compete with the amount.
 */
const BAR = {
  low: {
    tint: 'rgba(16,185,129,0.17)',
    fallback: 'border-emerald-100 bg-[#F1FDF7] dark:border-emerald-900 dark:bg-emerald-950',
  },
  high: {
    tint: 'rgba(245,158,11,0.17)',
    fallback: 'border-amber-100 bg-[#FFFCF0] dark:border-amber-900 dark:bg-amber-950',
  },
  critical: {
    tint: 'rgba(239,68,68,0.17)',
    fallback: 'border-red-100 bg-[#FEF5F5] dark:border-red-900 dark:bg-red-950',
  },
} as const;

/** Props of `StatusCard`. */
export interface StatusCardProps {
  /** The most prominent number and its label, e.g. "Remaining this week (4 days)" and ¥20,480. */
  /**
   * `label` names the number for screen readers, e.g. "Remaining this week (4
   * days)"; the card's title says it on screen. `caption`, when given, shows
   * above the number, for a hero the title doesn't describe, e.g. "Over for
   * this period".
   */
  hero: { label: string; value: Minor; caption?: string };
  /**
   * Changes when the hero starts showing another number, e.g. the period's
   * overspend instead of what is left, so it doesn't count from one to the other.
   */
  heroKey: string;
  /** What was spent against what is allowed, shown as amounts and as a ring. */
  spent: Minor;
  allowance: Minor;
  labels: AllowanceLabels;
  /** The band of the allowance used, which colors the card (BR-DSH-01). */
  use: AllowanceUse;
  /** Formats an amount in the account currency, e.g. 4865 as "¥4,865". */
  money: (amount: Minor) => string;
  /** Whether the card is in view, which its ring's pulse follows (see `DailyRing`). */
  active: boolean;
}

/**
 * Renders one of the home screen's status cards (BR-DSH-01, BR-DSH-07): the
 * hero number, and what was
 * spent against what is allowed, as amounts and as a ring (`DailyRing`). The
 * hero shows below 0 as a negative amount, e.g. "-¥1,200" (BR-DSH-02). Each
 * amount counts to its new value, and the card eases between green, amber,
 * and red with `use`. Each number reads as one element to screen readers,
 * with its settled value (BR-NFR-07).
 */
export function StatusCard({
  hero,
  heroKey,
  spent,
  allowance,
  labels,
  use,
  money,
  active,
}: StatusCardProps) {
  const { t } = useTranslation();
  const dark = useColorScheme() === 'dark';
  const progress = useSharedValue<number>(BAND[use]);

  useEffect(() => {
    progress.set(withTiming(BAND[use], shift));
  }, [use, progress]);

  const fill = dark ? FILL.dark : FILL.light;
  const style = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.get(), [0, 1, 2], [...fill]),
  }));
  const accent = ACCENT[use];

  return (
    <Animated.View style={style} className="grow overflow-hidden rounded-3xl">
      <View className="grow flex-row items-start gap-3 p-6">
        <View className="flex-1 gap-2">
          <View
            accessible
            accessibilityLabel={t('home.labelled', {
              label: hero.label,
              value: money(hero.value),
            })}
            className="gap-1"
          >
            {hero.caption && (
              <Text className={`text-sm font-medium uppercase ${accent}`}>{hero.caption}</Text>
            )}
            <CountingText
              key={heroKey}
              value={hero.value}
              format={money}
              adjustsFontSizeToFit
              numberOfLines={1}
              className={`text-6xl font-bold ${accent}`}
            />
          </View>
          <DailyAmounts spent={spent} allowance={allowance} money={money} labels={labels} />
        </View>
        {/* The ring at the top right, where it sat under the old chevron, so the cards keep their look. */}
        <View className="-mr-3 mt-3">
          <DailyRing
            spent={spent}
            allowance={allowance}
            money={money}
            labels={labels}
            active={active}
          />
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * Renders the thin bar that floats at the top of the home screen once the
 * cards have scrolled away (BR-DSH-08): one pill of Liquid Glass, or its solid
 * fallback, tinted a light tone of the band of the card in view, as the card
 * is, around `children`, the pager of `CompactStatusCard`s. It is one glass
 * surface however many cards it swipes between. Tapping it calls `onPress`,
 * e.g. to scroll up to the cards.
 */
export function CompactStatusBar({
  use,
  onPress,
  children,
}: {
  /** The band of the card in view. */
  use: AllowanceUse;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    // Not one element for screen readers: each card's hero, as a button, and its ring read on their own.
    <PressableScale accessible={false} onPress={onPress}>
      <GlassSurface
        tintColor={BAR[use].tint}
        fallbackClassName={`border ${BAR[use].fallback}`}
        style={{ borderRadius: 999 }}
      >
        {children}
      </GlassSurface>
    </PressableScale>
  );
}

/**
 * Renders a status card as a page of the floating bar (`CompactStatusBar`,
 * BR-DSH-08): the card's title, e.g. "Today", at its top left, the hero
 * number in its band's color, centered in the bar, and the ring, small, at
 * its right end. The hero counts to its new value, and both read to screen
 * readers as they do on the card (BR-NFR-07); the hero says that tapping
 * goes back to the cards.
 */
export function CompactStatusCard({
  hero,
  heroKey,
  spent,
  allowance,
  labels,
  use,
  money,
  active,
  title,
}: StatusCardProps & { title: string }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-1 p-1">
      {/* The title at the top left; as wide as the ring's side, so the amount sits in the middle. */}
      <View className="w-24 self-stretch pl-4 pt-1">
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          className="text-sm font-semibold text-gray-600 dark:text-gray-300"
        >
          {title}
        </Text>
      </View>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t('home.labelled', { label: hero.label, value: money(hero.value) })}
        accessibilityHint={t('home.backToCardsHint')}
        className="flex-1 items-center"
      >
        <CountingText
          key={heroKey}
          value={hero.value}
          format={money}
          adjustsFontSizeToFit
          numberOfLines={1}
          className={`text-center text-2xl font-bold ${ACCENT[use]}`}
        />
      </View>
      <View className="w-24 items-end">
        <DailyRing
          spent={spent}
          allowance={allowance}
          money={money}
          labels={labels}
          size="small"
          active={active}
        />
      </View>
    </View>
  );
}
