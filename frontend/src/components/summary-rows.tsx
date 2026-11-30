import { SymbolView } from 'expo-symbols';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import type { Minor } from '@/domain/money';

import { CountingText } from './counting-text';
import { PressableScale } from './pressable-scale';

/** The period's items a summary row opens an editor for. */
export type EditableItem = 'income' | 'fixed-expenses' | 'target';

/** One row of a period's summary. */
export interface SummaryRow {
  label: string;
  value: Minor;
  /** The editor the row opens, if any. */
  edit?: EditableItem;
  /** The color of its part of the money bar (`FLOW_COLORS`), shown as a dot before the label. */
  dot?: string;
}

/**
 * Renders a group of a period's summary (BR-DSH-03): a heading, then one card
 * of labelled amounts, each counting to its new value. A row in the money bar
 * starts with a dot of its color; the others keep the dot's space. Rows with an editor show a chevron and open
 * it. Each row reads as one element to screen readers, e.g. "Planned income:
 * ¥300,000" (BR-NFR-07).
 */
export function SummaryRows({
  title,
  rows,
  money,
  onEdit,
}: {
  title: string;
  rows: SummaryRow[];
  money: (amount: Minor) => string;
  onEdit: (item: EditableItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <View className="gap-3">
      <Text
        accessibilityRole="header"
        className="px-1 text-xl font-bold text-black dark:text-white"
      >
        {title}
      </Text>
      <View className="rounded-3xl bg-gray-100 px-4 dark:bg-gray-900">
        {rows.map((row, index) => {
          const label = t('home.labelled', { label: row.label, value: money(row.value) });
          const content = (
            <>
              <View className="flex-shrink flex-row items-center gap-2.5">
                {/* A row without a dot keeps its space, so every label lines up. */}
                <View className={`h-2.5 w-2.5 rounded-full ${row.dot ?? ''}`} />
                <Text className="flex-shrink text-base text-gray-600 dark:text-gray-400">
                  {row.label}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <CountingText
                  value={row.value}
                  format={money}
                  className={`text-base font-semibold ${
                    row.value < 0 ? 'text-red-600 dark:text-red-400' : 'text-black dark:text-white'
                  }`}
                />
                {row.edit && (
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right' }}
                    size={12}
                    tintColor="#9CA3AF"
                  />
                )}
              </View>
            </>
          );
          const className = `min-h-14 flex-row items-center justify-between gap-4 py-3 ${
            index > 0 ? 'border-t border-black/5 dark:border-white/10' : ''
          }`;
          const edit = row.edit;
          return edit ? (
            <PressableScale
              key={row.label}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityHint={t('home.editHint')}
              onPress={() => onEdit(edit)}
              className={className}
            >
              {content}
            </PressableScale>
          ) : (
            <View key={row.label} accessible accessibilityLabel={label} className={className}>
              {content}
            </View>
          );
        })}
      </View>
    </View>
  );
}
