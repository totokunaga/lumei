// Default category sets as GET /category-sets returns them, trimmed to what
// tests need. Names are the seed data's (backend/migration/*_seed_category_sets.up.sql),
// as listed under "Default category sets" in docs/requirements/business-requirements.md.
import type { DefaultCategorySet } from '@/domain/setup';

/** Builds a default category with its name in English, Japanese, and French. */
const category = (key: string, emoji: string, en: string, ja: string, fr: string) => ({
  key,
  emoji,
  name: { en, ja, fr },
});

export const japanSet: DefaultCategorySet = {
  region: 'jp',
  name: { en: 'Japan', ja: '日本', fr: 'Japon' },
  countries: ['JP'],
  categories: [
    category('eat_out', '🍔', 'Eat Out', '外食', 'Restaurant'),
    category('konbini', '🏪', 'Konbini', 'コンビニ', 'Konbini'),
  ],
};

export const euSet: DefaultCategorySet = {
  region: 'eu',
  name: { en: 'European Union', ja: '欧州連合（EU）', fr: 'Union européenne' },
  countries: ['DE', 'FR'],
  categories: [category('bakery', '🥖', 'Bakery', 'パン屋', 'Boulangerie')],
};

export const globalSet: DefaultCategorySet = {
  region: 'global',
  name: { en: 'Other', ja: 'その他', fr: 'Autre' },
  countries: [],
  categories: [category('grocery', '🛒', 'Grocery', '食料品', 'Courses')],
};

/** Every set, in the order the API returns them. */
export const categorySets = [japanSet, euSet, globalSet];
