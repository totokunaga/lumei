import {
  canArchive,
  defaultCategoryRenames,
  isCategoryNameTaken,
  moveItem,
} from '@/domain/category';

import { japanSet } from '../helpers/category-sets';

const categories = [
  { id: 'a', name: 'Coffee' },
  { id: 'b', name: 'Eat Out' },
];

describe('isCategoryNameTaken (BR-CAT-04)', () => {
  it.each([
    { name: 'the same name', input: 'Coffee', exceptId: undefined, taken: true },
    { name: 'another case', input: 'coffee', exceptId: undefined, taken: true },
    { name: 'spaces around it', input: '  eat out ', exceptId: undefined, taken: true },
    { name: 'a new name', input: 'Tea', exceptId: undefined, taken: false },
    { name: 'its own name, when renaming', input: 'COFFEE', exceptId: 'a', taken: false },
    { name: "another's name, when renaming", input: 'Eat Out', exceptId: 'a', taken: true },
  ])('returns $taken for $name', ({ input, exceptId, taken }) => {
    expect(isCategoryNameTaken(input, categories, exceptId)).toBe(taken);
  });
});

describe('canArchive (BR-CAT-03)', () => {
  it.each([
    { name: 'false for the last active category', active: 1, allowed: false },
    { name: 'true while another stays active', active: 2, allowed: true },
  ])('returns $name', ({ active, allowed }) => {
    expect(canArchive(active)).toBe(allowed);
  });
});

describe('moveItem (BR-CAT-02)', () => {
  it.each([
    { name: 'moves down', from: 0, to: 2, moved: ['b', 'c', 'a'] },
    { name: 'moves up', from: 2, to: 0, moved: ['c', 'a', 'b'] },
    { name: 'clamps past the end', from: 0, to: 9, moved: ['b', 'c', 'a'] },
    { name: 'keeps the order for an index outside', from: 5, to: 0, moved: ['a', 'b', 'c'] },
  ])('$name', ({ from, to, moved }) => {
    expect(moveItem(['a', 'b', 'c'], from, to)).toEqual(moved);
  });
});

describe('defaultCategoryRenames (BR-CAT-06)', () => {
  /** Derives IDs readably, e.g. `user-1/category/eat_out`. */
  const derivedId = (...parts: string[]) => parts.join('/');
  const eatOut = 'user-1/category/eat_out';
  const konbini = 'user-1/category/konbini';

  it.each([
    {
      name: 'renames untouched defaults into the new language',
      categories: [
        { id: eatOut, name: 'Eat Out' },
        { id: konbini, name: 'Konbini' },
      ],
      language: 'ja' as const,
      renames: [
        { id: eatOut, name: '外食' },
        { id: konbini, name: 'コンビニ' },
      ],
    },
    {
      name: 'renames a default named in another language than the current one',
      categories: [{ id: eatOut, name: ' restaurant ' }],
      language: 'ja' as const,
      renames: [{ id: eatOut, name: '外食' }],
    },
    {
      name: 'keeps a default the user renamed',
      categories: [
        { id: eatOut, name: 'Dining' },
        { id: konbini, name: 'Konbini' },
      ],
      language: 'ja' as const,
      renames: [{ id: konbini, name: 'コンビニ' }],
    },
    {
      name: 'keeps a category the user added, even with a default’s name',
      categories: [{ id: 'added', name: 'Eat Out' }],
      language: 'ja' as const,
      renames: [],
    },
    {
      name: 'skips a default whose new name another category has',
      categories: [
        { id: eatOut, name: 'Eat Out' },
        { id: 'added', name: '外食' },
      ],
      language: 'ja' as const,
      renames: [],
    },
    {
      name: 'skips a default whose new name an earlier rename takes',
      categories: [
        { id: eatOut, name: 'Eat Out' },
        { id: konbini, name: 'Konbini' },
      ],
      set: {
        ...japanSet,
        categories: japanSet.categories.map((category) => ({
          ...category,
          name: { ...category.name, ja: '外食' },
        })),
      },
      language: 'ja' as const,
      renames: [{ id: eatOut, name: '外食' }],
    },
    {
      name: 'nothing for defaults already in the language',
      categories: [
        { id: eatOut, name: '外食' },
        { id: konbini, name: 'コンビニ' },
      ],
      language: 'ja' as const,
      renames: [],
    },
    {
      name: 'renames back from Japanese into English',
      categories: [{ id: eatOut, name: '外食' }],
      language: 'en' as const,
      renames: [{ id: eatOut, name: 'Eat Out' }],
    },
  ])('$name', ({ categories: stored, set = japanSet, language, renames }) => {
    expect(defaultCategoryRenames(stored, set, { userId: 'user-1', language, derivedId })).toEqual(
      renames,
    );
  });
});
