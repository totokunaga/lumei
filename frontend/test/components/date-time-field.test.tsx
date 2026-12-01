import { render, screen } from '@testing-library/react-native';

import { DateTimeField } from '@/components/date-time-field.android';
import i18n from '@/i18n';

describe('DateTimeField on Android (BR-EXP-02, BR-NFR-07)', () => {
  beforeAll(() => i18n.changeLanguage('en'));

  it.each([
    {
      name: 'the date and the time',
      mode: undefined,
      buttons: [/^Date and time, Nov 9, 2026$/, /^Date and time, 12:30\sPM$/],
    },
    {
      name: 'only the date in date mode (BR-INC-07)',
      mode: 'date' as const,
      buttons: [/^Date and time, Nov 9, 2026$/],
    },
  ])('names each button with the field it sets, for TalkBack: $name', async ({ mode, buttons }) => {
    const value = new Date(2026, 10, 9, 12, 30).getTime();
    await render(
      <DateTimeField
        label="Date and time"
        value={value}
        onChange={jest.fn()}
        min={new Date(2026, 9, 25)}
        max={new Date(2026, 10, 9, 23, 59)}
        mode={mode}
      />,
    );

    expect(screen.getAllByRole('button')).toHaveLength(buttons.length);
    for (const name of buttons) {
      expect(screen.getByRole('button', { name })).toBeOnTheScreen();
    }
  });
});
