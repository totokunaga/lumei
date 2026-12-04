import { useTranslation } from 'react-i18next';

import type { PeriodSummary, TodayStatus, WeekStatus } from '@/domain/calculations';
import { allowanceUse, todayUse } from '@/domain/expense';
import type { Minor } from '@/domain/money';
import type { Period } from '@/domain/period';

import { CompactStatusCard, StatusCard, type StatusCardProps } from './status-card';

/** The floating bar's options: what tapping it does, e.g. scroll up to the cards. */
type Compact = { onPress: () => void };

/** Formats an amount in the account currency, e.g. 4865 as "¥4,865". */
type Money = (amount: Minor) => string;

/**
 * Props every card takes: `compact` renders it as the floating bar, under its
 * title, and says what tapping the bar does (BR-DSH-08).
 */
interface CardProps {
  money: Money;
  compact?: Compact;
}

/**
 * Renders a card's numbers as the card, or, `compact`, as the floating bar under its title (BR-DSH-08).
 */
function Card({
  compact,
  title,
  ...props
}: StatusCardProps & { compact?: Compact; title: string }) {
  return compact ? (
    <CompactStatusCard {...props} title={title} onPress={compact.onPress} />
  ) : (
    <StatusCard {...props} />
  );
}

/**
 * Renders today's numbers (BR-DSH-01, BR-DSH-02): remaining today as the hero, and today's spending against the daily
 * allowance as amounts and a ring. While the whole period is overspent, the
 * allowance shows 0 and the period's overspend becomes the hero, as a
 * negative amount under "Over for this period". The card is green below 65%
 * of the allowance, amber from 65%, and red from 80% (BR-DSH-01). `compact`
 * renders it as the floating bar instead (BR-DSH-08).
 */
export function TodayCard({ status, money, compact }: CardProps & { status: TodayStatus }) {
  const { t } = useTranslation();
  const periodOver = status.periodOverspend > 0;
  return (
    <Card
      compact={compact}
      title={t('home.today')}
      hero={
        periodOver
          ? {
              label: t('home.periodOver'),
              caption: t('home.periodOver'),
              value: -status.periodOverspend,
            }
          : { label: t('home.remainingToday'), value: status.remainingToday ?? 0 }
      }
      heroKey={periodOver ? 'periodOver' : 'remaining'}
      spent={status.spentToday}
      allowance={status.allowance}
      labels={{
        spent: t('home.spentToday'),
        allowance: t('home.allowance'),
        heading: t('home.spentOfAllowance'),
      }}
      use={todayUse(status)}
      money={money}
    />
  );
}

/**
 * Renders this week's numbers (BR-CALC-10, BR-DSH-07): remaining this week
 * as the hero, under a label with the week's days left, e.g. "Remaining this
 * week (4 days)", and the week's spending against the weekly allowance. While the
 * period is overspent, its overspend is the hero, as on today's card. It is
 * colored by the share of the weekly allowance spent, as today's card is by
 * the daily allowance's, and red over it.
 */
export function WeekCard({
  status,
  period,
  money,
  compact,
}: CardProps & { status: WeekStatus; period: Period }) {
  const { t } = useTranslation();
  const periodOver = status.periodOverspend > 0;
  const over = periodOver || (status.remaining ?? 0) < 0;
  return (
    <Card
      compact={compact}
      title={t('home.thisWeek')}
      hero={
        periodOver
          ? {
              label: t('home.periodOver'),
              caption: t('home.periodOver'),
              value: -status.periodOverspend,
            }
          : {
              label: t('home.remainingWeek', { count: status.daysLeft }),
              value: status.remaining ?? 0,
            }
      }
      heroKey={`${period.start}-${periodOver ? 'periodOver' : 'remaining'}`}
      spent={status.spent}
      allowance={status.allowance}
      labels={{
        spent: t('home.spentWeek'),
        allowance: t('home.weekAllowance'),
        heading: t('home.spentOfWeekAllowance'),
      }}
      use={over ? 'critical' : allowanceUse(status.spent, status.allowance)}
      money={money}
    />
  );
}

/**
 * Renders the period's numbers (BR-DSH-07): the budget left as
 * the hero (BR-CALC-08), under a label with the days left, e.g. "Remaining
 * this period (16 days)",
 * negative once the period is overspent (BR-DSH-02), and spending to date
 * against the spending budget. It is colored by the share of the budget
 * spent, in the same bands as today's card. The period's full summary is a
 * sheet the home screen's title opens (BR-DSH-03).
 */
export function PeriodCard({ summary, money, compact }: CardProps & { summary: PeriodSummary }) {
  const { t } = useTranslation();
  return (
    <Card
      compact={compact}
      title={t('home.thisPeriod')}
      hero={{
        label: t('home.remainingPeriod', { count: summary.daysLeft }),
        value: summary.budgetLeft,
      }}
      heroKey="budgetLeft"
      spent={summary.spentToDate}
      allowance={summary.budget}
      labels={{
        spent: t('home.spentToDate'),
        allowance: t('home.spendingBudget'),
        heading: t('home.spentOfBudget'),
      }}
      use={summary.budgetLeft < 0 ? 'critical' : allowanceUse(summary.spentToDate, summary.budget)}
      money={money}
    />
  );
}
