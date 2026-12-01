import { useTranslation } from 'react-i18next';

import { ItemListForm } from '@/components/item-list-form';
import { localToday } from '@/domain/date';
import { periodContaining } from '@/domain/period';
import { useSetupDraft } from '@/setup/draft';
import { useSetupFlow } from '@/setup/navigation';

/**
 * Renders the fixed expenses step (BR-INC-02): the fixed expense items of the
 * first period, each a name, an amount that may be 0 (BR-INC-04), an
 * optional note, and a repeat (BR-INC-07), counted in the period containing
 * today, which setup creates. Skipping leaves the period without fixed
 * expenses.
 */
export default function FixedExpensesStep() {
  const { t } = useTranslation();
  const flow = useSetupFlow();
  const currency = useSetupDraft((s) => s.currency) ?? 'USD';
  const fixedExpenses = useSetupDraft((s) => s.fixedExpenses);
  const setFixedExpenses = useSetupDraft((s) => s.setFixedExpenses);
  const periodStartDay = useSetupDraft((s) => s.periodStartDay);
  const today = localToday();

  return (
    <ItemListForm
      title={t('setup.fixedExpenses.title')}
      description={t('setup.fixedExpenses.description')}
      addLabel={t('setup.fixedExpenses.add')}
      placeholder={t('setup.fixedExpenses.placeholder')}
      withNote
      repeats={{ period: periodContaining(today, periodStartDay), today }}
      editing={flow.editing}
      currency={currency}
      initial={fixedExpenses}
      onSubmit={(items) => {
        setFixedExpenses(
          items.map(({ name, amount, note, repeat }) => ({
            name,
            amount,
            note,
            repeat: repeat ?? null,
          })),
        );
        flow.next('/setup/target');
      }}
      onSkip={() => {
        setFixedExpenses([]);
        flow.next('/setup/target');
      }}
    />
  );
}
