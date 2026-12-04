import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { getAnimatedStyle } from 'react-native-reanimated';

import { AmountInput } from '@/components/amount-input';

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

// Reanimated types its web build, whose `getAnimatedStyle` takes nothing;
// the native one Jest runs reads a component's current style.
const currentStyle = getAnimatedStyle as unknown as (view: unknown) => Record<string, unknown>;

/** Reads the display amount's underline style as it is drawn now. */
const underline = () => currentStyle(screen.getByTestId('editing-underline'));

describe('AmountInput', () => {
  it('grows the display amount’s underline from the left by scaling it, not by its width', async () => {
    await render(
      <AmountInput
        currency="JPY"
        locale="en"
        value=""
        onChangeText={() => {}}
        size="display"
        accessibilityLabel="Amount"
      />,
    );
    // Full width, from the left edge, scaled to nothing until editing starts.
    expect(underline()).toMatchObject({
      width: '100%',
      transformOrigin: 'left',
      transform: [{ scaleX: 0 }],
    });

    await fireEvent(screen.getByLabelText('Amount'), 'focus');
    await wait(400);
    expect(underline()).toMatchObject({ width: '100%', transform: [{ scaleX: 1 }] });

    await fireEvent(screen.getByLabelText('Amount'), 'blur');
    await wait(400);
    expect(underline()).toMatchObject({ width: '100%', transform: [{ scaleX: 0 }] });
  });
});
