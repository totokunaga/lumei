import { Canvas, Circle, Group, Path, Skia, vec } from '@shopify/react-native-skia';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, useColorScheme, View } from 'react-native';
import {
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { allowanceUse } from '@/domain/expense';
import type { Minor } from '@/domain/money';
import { useScreenFocused } from '@/lib/use-screen-focused';

import { CountingText } from './counting-text';
import { ringFillIn, ringMove, ringPing, useReduceMotion } from './motion';

/**
 * The ring's geometry for each size, in points: the canvas's side, with room
 * around the ring for the dot's pulse; the ring's radius and thickness; the
 * dot at the arc's end, its rim, and how far its pulse grows; and the share's
 * text. `small` is the floating bar's (BR-DSH-08).
 */
const GEOMETRY = {
  regular: {
    size: 96,
    radius: 32,
    stroke: 8,
    dot: 6,
    rim: 2,
    reach: 8,
    ping: 2,
    text: 'text-base',
  },
  small: {
    size: 48,
    radius: 17,
    stroke: 4,
    dot: 3.5,
    rim: 1.5,
    reach: 3,
    ping: 1.5,
    text: 'text-[10px]',
  },
} as const;

/** How large a ring is drawn: `regular` on the cards, `small` on the floating bar. */
export type RingSize = keyof typeof GEOMETRY;

/** The ring's colors: the arc and dot follow the band of the allowance used (BR-DSH-01). */
const COLORS = {
  light: {
    low: '#10B981',
    high: '#F59E0B',
    critical: '#EF4444',
    track: 'rgba(0,0,0,0.08)',
    rim: '#FFFFFF',
  },
  dark: {
    low: '#34D399',
    high: '#FBBF24',
    critical: '#F87171',
    track: 'rgba(255,255,255,0.12)',
    rim: '#111827',
  },
} as const;

/** The text color of the share and of spent today for each band. */
const TEXT = {
  low: 'text-black dark:text-white',
  high: 'text-amber-700 dark:text-amber-300',
  critical: 'text-red-600 dark:text-red-400',
} as const;

/**
 * Builds the full circle the arc is trimmed from, starting at 3 o'clock; the group turns it to start at 12.
 * @returns The circle's path for a ring of that size.
 */
const circleOf = (size: RingSize) => {
  const { size: side, radius } = GEOMETRY[size];
  const builder = Skia.PathBuilder.Make();
  builder.addCircle(side / 2, side / 2, radius);
  return builder.detach();
};

/** Each size's circle, built once. */
const CIRCLES = { regular: circleOf('regular'), small: circleOf('small') };

/** What the ring and the amounts measure, e.g. today's spending against the daily allowance. */
export interface AllowanceLabels {
  /** e.g. "Spent today". */
  spent: string;
  /** e.g. "Daily allowance". */
  allowance: string;
  /** Both, as the amounts' heading, e.g. "Spent today / Daily allowance". */
  heading: string;
}

/** Props of `DailyRing` and `DailyAmounts`. */
interface DailyProps {
  spent: Minor;
  allowance: Minor;
  /** Formats an amount in the account currency, e.g. 2000 as "¥2,000". */
  money: (amount: Minor) => string;
  /** What they measure; today's spending against the daily allowance when omitted. */
  labels?: AllowanceLabels;
}

/** Props of `DailyRing`. */
interface DailyRingProps extends DailyProps {
  /** `regular` when omitted. */
  size?: RingSize;
  /**
   * Whether the ring is in view, e.g. its card is the pager's page and isn't
   * scrolled away: only then does its dot pulse. True when omitted.
   */
  active?: boolean;
}

/**
 * Names today's spending against the daily allowance (BR-DSH-01), which the
 * ring and the amounts show unless given other labels.
 * @returns The labels in the app language.
 */
const useLabels = (labels: AllowanceLabels | undefined): AllowanceLabels => {
  const { t } = useTranslation();
  return (
    labels ?? {
      spent: t('home.spentToday'),
      allowance: t('home.allowance'),
      heading: t('home.spentOfAllowance'),
    }
  );
};

/**
 * Works out how much of today's allowance is spent (BR-DSH-01).
 * @returns The share, 0–1 for the ring, which is full over the allowance or
 *   without one; and the share as written, e.g. "87%", or "–" without an
 *   allowance while the period is overspent.
 */
const shareOf = (spent: Minor, allowance: Minor, locale: string) => {
  if (allowance <= 0) {
    return { fill: 1, text: '–' };
  }
  const share = spent / allowance;
  return {
    fill: Math.min(1, Math.max(0, share)),
    text: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(
      share,
    ),
  };
};

/**
 * Renders today's spending against the daily allowance as a ring
 * (BR-DSH-01), or, given other labels, this week's against the weekly
 * allowance or the period's against its budget (BR-DSH-07): the arc fills clockwise from the top toward the allowance,
 * with a dot at its end carrying a radar pulse, as the chart's today dot
 * does, and the share spent in its center. It is green below 65% of the
 * allowance, amber from 65%, and red from 80%. Over the allowance, or without
 * one while the period is overspent, the ring is full and red (BR-DSH-02).
 * On first show the arc fills from empty; later changes move it to the new
 * share. With Reduce Motion it is in place at once, without the pulse,
 * which also pauses while the screen isn't in front or the ring isn't
 * `active`. It reads as one element
 * to screen readers, e.g. "Spent today: ¥2,000, Daily allowance: ¥6,000, 33%"
 * (BR-NFR-07). `size="small"` draws it smaller and thinner, for the
 * floating bar (BR-DSH-08).
 */
export function DailyRing({
  spent,
  allowance,
  money,
  labels,
  size = 'regular',
  active = true,
}: DailyRingProps) {
  const { size: side, radius, stroke, dot, rim, reach, ping, text } = GEOMETRY[size];
  const center = side / 2;
  const { t, i18n } = useTranslation();
  const names = useLabels(labels);
  const colors = COLORS[useColorScheme() === 'dark' ? 'dark' : 'light'];
  const reduceMotion = useReduceMotion();
  const focused = useScreenFocused();
  const use = allowanceUse(spent, allowance);
  const accent = colors[use];
  const share = shareOf(spent, allowance, i18n.language);

  // How much of the ring is filled, 0–1; it fills from empty the first time.
  const filled = useSharedValue(0);
  const shown = useRef(false);
  useEffect(() => {
    filled.set(withTiming(share.fill, shown.current ? ringMove : ringFillIn));
    shown.current = true;
  }, [share.fill, filled]);

  const pulsing = active && focused && !reduceMotion;
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (pulsing) {
      pulse.set(0);
      pulse.set(withRepeat(withTiming(1, ringPing), -1, false));
    } else {
      cancelAnimation(pulse);
      pulse.set(0);
    }
    return () => cancelAnimation(pulse);
  }, [pulsing, pulse]);

  // The dot sits at the arc's end, clockwise from 12 o'clock.
  const dotX = useDerivedValue(
    () => center + radius * Math.cos(2 * Math.PI * filled.get() - Math.PI / 2),
  );
  const dotY = useDerivedValue(
    () => center + radius * Math.sin(2 * Math.PI * filled.get() - Math.PI / 2),
  );
  const pulseRadius = useDerivedValue(() => dot + pulse.get() * reach);
  const pulseOpacity = useDerivedValue(() => (1 - pulse.get()) * 0.6);

  return (
    <View
      accessible
      accessibilityLabel={`${t('home.pair', {
        first: t('home.labelled', { label: names.spent, value: money(spent) }),
        second: t('home.labelled', { label: names.allowance, value: money(allowance) }),
        // The ring's color, in words (BR-NFR-07).
      })}, ${share.text}, ${t(`home.use.${use}`)}`}
      style={{ width: side, height: side }}
      className="items-center justify-center"
    >
      <Canvas style={{ position: 'absolute', width: side, height: side }}>
        <Circle
          cx={center}
          cy={center}
          r={radius}
          color={colors.track}
          style="stroke"
          strokeWidth={stroke}
        />
        <Group transform={[{ rotate: -Math.PI / 2 }]} origin={vec(center, center)}>
          <Path
            path={CIRCLES[size]}
            color={accent}
            style="stroke"
            strokeWidth={stroke}
            strokeCap="round"
            end={filled}
          />
        </Group>
        {pulsing && (
          <Circle
            cx={dotX}
            cy={dotY}
            r={pulseRadius}
            color={accent}
            style="stroke"
            strokeWidth={ping}
            opacity={pulseOpacity}
          />
        )}
        <Circle cx={dotX} cy={dotY} r={dot} color={colors.rim} />
        <Circle cx={dotX} cy={dotY} r={dot - rim} color={accent} />
      </Canvas>
      {/* Shrinks to stay inside the ring, e.g. "125%" at a large text size. */}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ maxWidth: 2 * (radius - stroke / 2) }}
        className={`${text} font-bold ${TEXT[use]}`}
      >
        {share.text}
      </Text>
    </View>
  );
}

/**
 * Renders spent today against the daily allowance under the hero, as
 * "¥2,000 / ¥6,000" under "Spent today / Daily allowance", each counting to
 * its new value; spent today turns red over the allowance (BR-DSH-02).
 * Screen readers skip it: `DailyRing` reads both amounts.
 */
export function DailyAmounts({ spent, allowance, money, labels }: DailyProps) {
  const names = useLabels(labels);
  const use = allowanceUse(spent, allowance);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="gap-0.5"
    >
      <Text className="text-sm text-gray-600 dark:text-gray-400">{names.heading}</Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className="text-2xl font-normal text-black dark:text-white"
      >
        <CountingText
          value={spent}
          format={money}
          className={use === 'low' ? undefined : TEXT[use]}
        />
        <Text className="text-gray-500 dark:text-gray-400">
          {' / '}
          <CountingText value={allowance} format={money} />
        </Text>
      </Text>
    </View>
  );
}
