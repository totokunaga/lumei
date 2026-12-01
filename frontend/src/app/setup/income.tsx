import { useTranslation } from 'react-i18next';

import { ItemListForm } from '@/components/item-list-form';
import { localToday } from '@/domain/date';
import { periodContaining } from '@/domain/period';
import { useSetupDraft } from '@/setup/draft';
import { useSetupFlow } from '@/setup/navigation';

/**
 * Renders the income step (BR-INC-01): the income items of the first period,
 * each a name, an amount, an optional note, and a repeat (BR-INC-07), counted
 * in the period containing today, which setup creates. Skipping leaves the
 * period without income, to be added later.
 */
export default function IncomeStep() {
  const { t } = useTranslation();
  const flow = useSetupFlow();
  const currency = useSetupDraft((s) => s.currency) ?? 'USD';
  const incomes = useSetupDraft((s) => s.incomes);
  const setIncomes = useSetupDraft((s) => s.setIncomes);
  const periodStartDay = useSetupDraft((s) => s.periodStartDay);
  const today = localToday();

  return (
    <ItemListForm
      title={t('setup.income.title')}
      description={t('setup.income.description')}
      addLabel={t('setup.income.add')}
      placeholder={t('setup.income.placeholder')}
      repeats={{ period: periodContaining(today, periodStartDay), today, counts: 'payments' }}
      editing={flow.editing}
      currency={currency}
      initial={incomes}
      onSubmit={(items) => {
        setIncomes(items);
        flow.next('/setup/fixed-expenses');
      }}
      onSkip={() => {
        setIncomes([]);
        flow.next('/setup/fixed-expenses');
      }}
    />
  );
}
