// Formats amounts in the account currency for the app language.
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { type CurrencyCode, formatMoney, type Minor } from '@/domain/money';

/**
 * Formats amounts in a currency, the way the app language writes them
 * (BR-NFR-06). The function keeps its identity until the currency or the
 * language changes, so memoized rows that take it don't render again.
 * @returns A formatter, e.g. 1200 as "¥1,200".
 */
export const useMoney = (currency: CurrencyCode): ((amount: Minor) => string) => {
  const { i18n } = useTranslation();
  const language = i18n.language;
  return useCallback(
    (amount: Minor) => formatMoney(amount, currency, language),
    [currency, language],
  );
};
