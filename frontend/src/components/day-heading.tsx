import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

/**
 * Renders a day's heading in home's list (BR-DSH-06), with the total of its
 * records on the right, lined up with the amounts in its card, e.g.
 * "Yesterday   ¥2,000". It reads as one heading to screen readers, e.g.
 * "Yesterday: ¥2,000 in total".
 */
export function DayHeading({ label, total }: { label: string; total: string }) {
  const { t } = useTranslation();
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={t('home.dayTotal', { day: label, amount: total })}
      className="flex-row items-baseline justify-between gap-4 pb-3 pl-1 pr-4 pt-7"
    >
      <Text className="text-xl font-bold text-black dark:text-white">{label}</Text>
      <Text className="text-base font-semibold text-gray-500 dark:text-gray-400">{total}</Text>
    </View>
  );
}
