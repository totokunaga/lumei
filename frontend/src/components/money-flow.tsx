import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import type { PeriodSummary } from '@/domain/calculations';
import type { Minor } from '@/domain/money';

import { EASE_OUT } from './motion';

/**
 * The color of each part of a period's money, shared by the bar and the
 * summary's rows, so a row's dot names its part of the bar.
 */
export const FLOW_COLORS = {
  // A softer red: fixed costs are expected, not a warning.
  fixed: 'bg-red-400 dark:bg-red-500',
  spent: 'bg-orange-400 dark:bg-orange-400',
  // Spending past the budget deepens to a burnt orange; red is already fixed expenses.
  over: 'bg-orange-700 dark:bg-orange-600',
  left: 'bg-emerald-500 dark:bg-emerald-400',
  target: 'bg-blue-500 dark:bg-blue-400',
} as const;

const fill = { duration: 700, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

/**
 * Renders where a period's income goes (BR-DSH-03, BR-CALC-02,
 * BR-CALC-08): one bar split, from the left, into the fixed expenses in
 * red, the spending to date in orange, the budget left in green, and the
 * saving target in blue, each as wide as its amount. Spending deepens to a
 * burnt orange once the period is overspent (BR-DSH-02), when nothing is
 * left. The bar fills from the left as it appears, and screen readers read
 * each part's share, e.g. "Fixed expenses 33%, …".
 */
export function MoneyFlow({ summary }: { summary: PeriodSummary }) {
  const { t } = useTranslation();
  const over = summary.budgetLeft < 0;
  const parts = [
    { key: 'fixed', label: t('home.fixedExpenses'), amount: summary.fixedExpenses },
    { key: over ? 'over' : 'spent', label: t('home.spentToDate'), amount: summary.spentToDate },
    { key: 'left', label: t('home.budgetLeft'), amount: Math.max(summary.budgetLeft, 0) },
    { key: 'target', label: t('home.savingTarget'), amount: summary.savingTarget },
  ] satisfies { key: keyof typeof FLOW_COLORS; label: string; amount: Minor }[];
  const total = parts.reduce((sum, part) => sum + part.amount, 0);

  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(1, fill));
  }, [progress]);
  const reveal = useAnimatedStyle(() => ({
    transformOrigin: 'left',
    transform: [{ scaleX: progress.get() }],
  }));

  if (total <= 0) {
    return null;
  }
  const shown = parts.filter((part) => part.amount > 0);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={shown
        .map((part) =>
          t('summary.share', {
            label: part.label,
            // A part the bar shows is never read as 0%, however small.
            percent: Math.max(1, Math.round((part.amount / total) * 100)),
          }),
        )
        .join(', ')}
      className="h-4 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-900"
    >
      <Animated.View style={reveal} className="h-full flex-row gap-0.5">
        {shown.map((part) => (
          <View
            key={part.key}
            testID={`flow-${part.key}`}
            style={{ flexGrow: part.amount, flexBasis: 0 }}
            className={FLOW_COLORS[part.key]}
          />
        ))}
      </Animated.View>
    </View>
  );
}
