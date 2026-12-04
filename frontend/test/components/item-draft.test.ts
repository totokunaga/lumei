import { type ItemDraft, itemDraftSchema, toItemFields } from '@/components/item-draft';

const draft = (overrides: Partial<ItemDraft>): ItemDraft => ({
  name: 'Rent',
  amount: '1000',
  note: '',
  repeat: { unit: 'none', every: '1', from: '2026-11-01' },
  ...overrides,
});

/** Lists each issue as its field and its message, a key under `setup.errors`. */
const issues = (value: ItemDraft, skipBlank = false) =>
  (itemDraftSchema('JPY', { skipBlank }).safeParse(value).error?.issues ?? []).map(
    (issue) => `${issue.path.join('.')}: ${issue.message}`,
  );

describe('itemDraftSchema (BR-INC-01, BR-INC-02, BR-INC-04, BR-INC-07)', () => {
  it.each([
    { name: 'a named amount', value: draft({}), skipBlank: false, expected: [] },
    { name: 'an amount of 0', value: draft({ amount: '0' }), skipBlank: false, expected: [] },
    {
      name: 'a missing name',
      value: draft({ name: '  ' }),
      skipBlank: false,
      expected: ['name: nameRequired'],
    },
    {
      name: 'decimals the currency lacks',
      value: draft({ amount: '10.5' }),
      skipBlank: false,
      expected: ['amount: invalidAmount'],
    },
    {
      name: 'a repeat without a valid N',
      value: draft({ repeat: { unit: 'week', every: '0', from: '2026-11-01' } }),
      skipBlank: false,
      expected: ['repeat: invalidRepeatEvery'],
    },
    {
      name: 'a blank item, where a list leaves it out',
      value: draft({ name: '', amount: '' }),
      skipBlank: true,
      expected: [],
    },
    {
      name: 'a blank item, where one is needed',
      value: draft({ name: '', amount: '' }),
      skipBlank: false,
      expected: ['name: nameRequired', 'amount: invalidAmount'],
    },
  ])('checks $name', ({ value, skipBlank, expected }) => {
    expect(issues(value, skipBlank)).toEqual(expected);
  });
});

describe('toItemFields', () => {
  it('reads the name trimmed, the amount in minor units, an empty note as null, and the repeat', () => {
    expect(
      toItemFields(
        draft({
          name: ' Rent ',
          amount: '1000',
          note: '  ',
          repeat: { unit: 'week', every: '2', from: '2026-11-03' },
        }),
        'JPY',
      ),
    ).toEqual({
      name: 'Rent',
      amount: 1_000,
      note: null,
      repeat: { unit: 'week', every: 2, from: '2026-11-03' },
    });
  });
});
