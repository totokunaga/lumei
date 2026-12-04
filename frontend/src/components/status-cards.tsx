import { useTranslation } from 'react-i18next';

import type { PeriodSummary, TodayStatus, WeekStatus } from '@/domain/calculations';
import { type AllowanceUse, periodUse, todayUse, weekUse } from '@/domain/expense';
import type { Minor } from '@/domain/money';
import type { Period } from '@/domain/period';

import { CompactStatusCard, StatusCard, type StatusCardProps } from './status-card';

/** Formats an amount in the account currency, e.g. 4865 as "¥4,865". */
type Money = (amount: Minor) => string;

/**
 * Props every card takes: `compact` renders it as a page of the floating bar,
 * under its title (BR-DSH-08); `active` says whether it is in view, which its
 * ring's pulse follows.
 */
interface CardProps {
  money: Money;
  compact?: boolean;
  active: boolean;
}

/**
 * Renders a card's numbers as the card, or, `compact`, as a page of the
 * floating bar under its title (BR-DSH-08).
 */
function Card({
  compact = false,
  title,
  ...props
}: StatusCardProps & { compact?: boolean; title: string }) {
  return compact ? <CompactStatusCard {...props} title={title} /> : <StatusCard {...props} />;
}

/**
 * Renders today's numbers (BR-DSH-01, BR-DSH-02): remaining today as the hero, and today's spending against the daily
 * allowance as amounts and a ring. While the whole period is overspent, the
 * allowance shows 0 and the period's overspend becomes the hero, as a
 * negative amount under "Over for this period". The card is green below 65%
 * of the allowance, amber from 65%, and red from 80% (BR-DSH-01). `compact`
 * renders it as the floating bar instead (BR-DSH-08).
 */
export function TodayCard({ status, money, compact, active }: CardProps & { status: TodayStatus }) {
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
      active={active}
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
  active,
}: CardProps & { status: WeekStatus; period: Period }) {
  const { t } = useTranslation();
  const periodOver = status.periodOverspend > 0;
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
      use={weekUse(status)}
      money={money}
      active={active}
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
export function PeriodCard({
  summary,
  money,
  compact,
  active,
}: CardProps & { summary: PeriodSummary }) {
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
      use={periodUse(summary)}
      money={money}
      active={active}
    />
  );
}

/** Home's status cards, in the pager's order (BR-DSH-07). */
export const STATUS_CARDS = ['today', 'week', 'period'] as const;

/** One of home's status cards. */
export type StatusCardKind = (typeof STATUS_CARDS)[number];

/** The current period's numbers home's status cards show (BR-DSH-01, BR-DSH-07). */
export interface CurrentNumbers {
  status: TodayStatus;
  week: WeekStatus;
  summary: PeriodSummary;
  period: Period;
}

/**
 * Renders one of home's status cards from the current period's numbers, or,
 * `compact`, its page of the floating bar (BR-DSH-07, BR-DSH-08).
 */
export function StatusCardFor({
  kind,
  numbers,
  ...props
}: CardProps & { kind: StatusCardKind; numbers: CurrentNumbers }) {
  switch (kind) {
    case 'today':
      return <TodayCard status={numbers.status} {...props} />;
    case 'week':
      return <WeekCard status={numbers.week} period={numbers.period} {...props} />;
    case 'period':
      return <PeriodCard summary={numbers.summary} {...props} />;
  }
}

/**
 * Picks the band a status card is colored by, as the card itself is
 * (BR-DSH-01, BR-DSH-07), e.g. for the floating bar's tint.
 * @returns E.g. 'high' for today's card from 65% of the allowance spent.
 */
export const statusCardUse = (kind: StatusCardKind, numbers: CurrentNumbers): AllowanceUse => {
  switch (kind) {
    case 'today':
      return todayUse(numbers.status);
    case 'week':
      return weekUse(numbers.week);
    case 'period':
      return periodUse(numbers.summary);
  }
};
