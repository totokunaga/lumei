import { useTranslation } from 'react-i18next';

import { changeLanguage, type Language, useLanguage } from '@/i18n';

import type { MenuOption } from './menu-picker.types';
import { SelectRow } from './select-row';

/** Each language in its own name, so anyone can find theirs. */
const LANGUAGES: MenuOption<Language>[] = [
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
  { value: 'fr', label: 'Français' },
];

/**
 * Renders the app language as a dropdown row, starting on the device's
 * language; choosing one switches the app to it and remembers it on the
 * device (BR-SET-01), then calls `onChange`, which the switch doesn't wait for.
 */
export function LanguagePicker({ onChange }: { onChange?: (language: Language) => void }) {
  const { t } = useTranslation();
  const language = useLanguage();

  return (
    <SelectRow
      label={t('setup.region.language')}
      options={LANGUAGES}
      value={language}
      onChange={(language) => {
        void changeLanguage(language);
        onChange?.(language);
      }}
    />
  );
}
