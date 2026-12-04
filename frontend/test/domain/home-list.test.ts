import { type HomeList, type HomeListItem, homeListItems, homeListKey } from '@/domain/home-list';

/** Builds a record, an expense or extra income, on a day. */
const record = (id: string, date: string, amount: number) => ({ id, date, amount });

type DayEntry = ReturnType<typeof record>;

const lunch = record('lunch', '2026-11-03', 1_200);
const coffee = record('coffee', '2026-11-03', 400);
const train = record('train', '2026-11-02', 300);
const bonus = record('bonus', '2026-11-02', 5_000);

/** Names each entry the way the list's keys do, e.g. `day-expense-2026-11-03`. */
const keys = (items: HomeListItem<DayEntry, DayEntry>[]) => items.map(homeListKey);

describe('homeListItems (BR-DSH-06, BR-EXP-10)', () => {
  it.each<{
    name: string;
    list: HomeList;
    expenses: DayEntry[];
    filtered: boolean;
    extraIncome: DayEntry[];
    expected: string[];
  }>([
    {
      name: 'the fixed expenses, then each day with its expenses',
      list: 'expenses',
      expenses: [lunch, coffee, train],
      filtered: false,
      extraIncome: [bonus],
      expected: [
        'planned-fixed-expenses',
        'day-expense-2026-11-03',
        'lunch',
        'coffee',
        'day-expense-2026-11-02',
        'train',
      ],
    },
    {
      name: 'the fixed expenses, then nothing, without expenses',
      list: 'expenses',
      expenses: [],
      filtered: false,
      extraIncome: [bonus],
      expected: ['planned-fixed-expenses', 'nothing'],
    },
    {
      name: 'only the days a filter matches',
      list: 'expenses',
      expenses: [train],
      filtered: true,
      extraIncome: [],
      expected: ['day-expense-2026-11-02', 'train'],
    },
    {
      name: 'nothing at all, for a filter that matches nothing',
      list: 'expenses',
      expenses: [],
      filtered: true,
      extraIncome: [],
      expected: [],
    },
    {
      name: 'the planned income, then each day with its extra income',
      list: 'income',
      expenses: [lunch],
      filtered: false,
      extraIncome: [bonus],
      expected: ['planned-income', 'day-income-2026-11-02', 'bonus'],
    },
    {
      name: 'the planned income, then nothing, without extra income',
      list: 'income',
      expenses: [lunch],
      filtered: true,
      extraIncome: [],
      expected: ['planned-income', 'nothing'],
    },
  ])('lists $name', ({ list, expenses, filtered, extraIncome, expected }) => {
    expect(keys(homeListItems({ list, expenses, filtered, extraIncome }))).toEqual(expected);
  });

  it("gives each day its total, and marks its first and last rows for their card's ends", () => {
    const items = homeListItems<DayEntry, DayEntry>({
      list: 'expenses',
      expenses: [lunch, coffee, train],
      filtered: true,
      extraIncome: [],
    });
    expect(items).toEqual([
      { kind: 'day', date: '2026-11-03', total: 1_600, income: false },
      { kind: 'expense', expense: lunch, first: true, last: false },
      { kind: 'expense', expense: coffee, first: false, last: true },
      { kind: 'day', date: '2026-11-02', total: 300, income: false },
      { kind: 'expense', expense: train, first: true, last: true },
    ]);
  });

  it('marks the income list’s days as income', () => {
    expect(
      homeListItems<DayEntry, DayEntry>({
        list: 'income',
        expenses: [],
        filtered: false,
        extraIncome: [bonus],
      }),
    ).toEqual([
      { kind: 'planned', of: 'income' },
      { kind: 'day', date: '2026-11-02', total: 5_000, income: true },
      { kind: 'income', income: bonus, first: true, last: true },
    ]);
  });
});
