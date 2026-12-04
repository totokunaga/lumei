import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import type { PeriodItems } from '@/db/records';
import { incomeShareUse, shareOfIncome } from '@/domain/calculations';
import type { CurrencyCode } from '@/domain/money';
import { periodTotal } from '@/domain/repeat';
import { useMoney } from '@/lib/use-money';

import { CountingText } from './counting-text';
import { ringFillIn, ringMove } from './motion';
import { ProgressRing } from './progress-ring';

/** The arc's color for each band of the share of income, as home's rings color theirs (BR-INC-02). */
const ARC = {
  low: { light: '#10B981', dark: '#34D399' },
  high: { light: '#F59E0B', dark: '#FBBF24' },
  critical: { light: '#EF4444', dark: '#F87171' },
} as const;

/** The arc's color for how far it has filled, so it turns amber, then red, as it passes 50% and 75%. */
const arcAt = (filled: number) => {
  'worklet';
  return ARC[incomeShareUse(filled)];
};

/** The share's text, under the total, with only the share itself in bold. */
const CAPTION = 'text-center text-lg text-gray-600 dark:text-gray-300';

/** Stands in for the share in its sentence, to find the words around it. */
const SHARE = '\u0000';

/**
 * Renders a period's fixed expenses against its planned income
 * (BR-INC-02), each at its amount for the period (BR-CALC-11), above their
 * list: a ring filled to their share of it, with their total, large
 * and bold, over the share, e.g. "¥100,000" over "33% of total income",
 * with only "33%" in bold.
 * Without planned income the ring is empty and says so. The total and the
 * share count up from 0 each time the screen opens, then to each
 * new value, as the ring fills and moves as home's do. The ring is green up
 * to 50% of income, amber up to 75%, and red from 76%, fading from one to
 * the next as it fills past each.
 */
export function IncomeShare({ items, currency }: { items: PeriodItems; currency: CurrencyCode }) {
  const { t, i18n } = useTranslation();
  const money = useMoney(currency);
  const total = periodTotal(items.period, items.fixedExpenses);
  const share = shareOfIncome(total, periodTotal(items.period, items.incomes));
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 0,
  });
  const ofIncome = (whole: number) =>
    t('budget.fixedExpenses.ofIncome', { share: percent.format(whole / 100) });
  const caption =
    share === null ? t('budget.fixedExpenses.noIncome') : ofIncome(Math.round(share * 100));
  // The words around the share, which comes first in English and last in Japanese.
  const [before, after] = t('budget.fixedExpenses.ofIncome', { share: SHARE }).split(SHARE);
  return (
    <ProgressRing
      fill={share ?? 0}
      colorAt={arcAt}
      accessibilityLabel={t('home.labelled', {
        label: t('budget.fixedExpenses.title'),
        value: `${money(total)}, ${caption}`,
      })}
    >
      <CountingText
        value={total}
        // Counts up from 0 each time the screen opens, finishing as the ring
        // fills, and to a new value as the ring moves to it.
        from={0}
        fromDuration={ringFillIn.duration}
        duration={ringMove.duration}
        format={money}
        numberOfLines={1}
        adjustsFontSizeToFit
        className="text-3xl font-bold text-black dark:text-white"
      />
      {share === null ? (
        <Text className={CAPTION}>{caption}</Text>
      ) : (
        <Text accessibilityLabel={caption} className={CAPTION}>
          {before}
          <CountingText
            value={Math.round(share * 100)}
            // Counts up in whole percents with the total, e.g. 0% to 33%.
            from={0}
            fromDuration={ringFillIn.duration}
            duration={ringMove.duration}
            format={(whole) => percent.format(whole / 100)}
            className="font-bold text-gray-700 dark:text-gray-200"
          />
          {after}
        </Text>
      )}
    </ProgressRing>
  );
}
