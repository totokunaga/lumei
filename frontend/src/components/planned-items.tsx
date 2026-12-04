import { SymbolView } from 'expo-symbols';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import type { Minor } from '@/domain/money';

import { DayHeading } from './day-heading';
import { PressableScale } from './pressable-scale';

/**
 * Renders the period's planned income or fixed expenses at the top of their
 * list on home (BR-DSH-06): a heading with their total, and one compact
 * card, the same height for any number of items, naming them on one line,
 * e.g. "Tuition, Netflix, Water, …", with how many there are. It opens their
 * editor (BR-INC-01, BR-INC-02), which lists them in full; screen readers
 * hear every item with its amount. Callers pass each item's amount for the
 * period (BR-INC-07). Without items, the card offers to add some, e.g. "Add
 * fixed expenses".
 */
export function PlannedItems({
  title,
  addLabel,
  items,
  money,
  onPress,
}: {
  title: string;
  addLabel: string;
  items: { id: string; name: string; amount: Minor }[];
  money: (amount: Minor) => string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const total = items.reduce((sum, item) => sum + item.amount, 0);
  return (
    <View>
      <DayHeading label={title} total={money(total)} />
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={
          items.length > 0
            ? items.map((item) => `${item.name}, ${money(item.amount)}`).join('; ')
            : addLabel
        }
        accessibilityHint={t('home.editHint')}
        onPress={onPress}
        className="min-h-14 flex-row items-center gap-3 rounded-3xl bg-gray-100 px-4 py-3 dark:bg-gray-900"
      >
        {items.length > 0 ? (
          // One line of names, however many items: the editor lists them in full.
          <View className="flex-1 gap-0.5">
            <Text numberOfLines={1} className="text-base font-semibold text-black dark:text-white">
              {items.map((item) => item.name).join(', ')}
            </Text>
            <Text className="text-sm text-gray-500 dark:text-gray-400">
              {t('home.itemCount', { count: items.length })}
            </Text>
          </View>
        ) : (
          <Text className="flex-1 text-base font-semibold text-emerald-600 dark:text-emerald-400">
            {addLabel}
          </Text>
        )}
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right' }}
          size={12}
          tintColor="#9CA3AF"
        />
      </PressableScale>
    </View>
  );
}
