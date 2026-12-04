import { useEffect, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  type TextInputInstance,
  type TextInputProps,
  View,
} from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import {
  CURRENCIES,
  type CurrencyCode,
  currencySymbol,
  formatAmountText,
  readAmountText,
} from '@/domain/money';

import { EASE_OUT } from './motion';
import { TextField } from './text-field';

/** Props of `AmountInput`: a `TextInput`'s, plus the currency and language. */
interface AmountInputProps extends Omit<TextInputProps, 'keyboardType'> {
  currency: CurrencyCode;
  /** The app language, which decides the symbol, e.g. "￥" in Japanese, and the grouping. */
  locale: string;
  /**
   * The amount as typed, without grouping and with `.` as the decimal
   * separator, e.g. `"1234.5"`: what `parseAmount` reads. `onChangeText`
   * receives it in the same form.
   */
  value: string;
  /** Shows the field in the error color. */
  invalid?: boolean;
  /**
   * `field` (the default) draws a text box; `display` draws the amount as
   * large bold text with no box, centred, as a sheet's headline, with a gray
   * underline that grows in from the left while it is being edited.
   */
  size?: 'field' | 'display';
}

/**
 * Renders a text field for an amount in the account currency, with the
 * currency symbol in front and a number pad with a decimal key only when the
 * currency has decimals (none for JPY, BR-EXP-08). The amount and the
 * placeholder are shown grouped the way the app language writes numbers,
 * e.g. "1,234.5" in English and "1 234,5" in French.
 */
export function AmountInput({
  currency,
  locale,
  value,
  onChangeText,
  placeholder,
  invalid = false,
  size = 'field',
  className,
  ...props
}: AmountInputProps) {
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInputInstance>(null);
  // For the display amount: the width it may use, and its symbol's and text's widths at full size.
  const [measured, setMeasured] = useState({ row: 0, symbol: 0, amount: 0 });
  const measure = (key: keyof typeof measured) => (event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    setMeasured((current) => (current[key] === width ? current : { ...current, [key]: width }));
  };
  const symbol = currencySymbol(currency, locale);
  const field = {
    ...props,
    value: formatAmountText(value, locale),
    onChangeText: (text: string) => onChangeText?.(readAmountText(text, currency, locale)),
    placeholder: placeholder && formatAmountText(placeholder, locale),
    keyboardType: CURRENCIES[currency] === 0 ? 'number-pad' : 'decimal-pad',
    placeholderTextColor: '#9CA3AF',
  } as const;

  if (size === 'display') {
    const shown = field.value || field.placeholder || '';
    // Shrinks the symbol and amount together when they don't fit at full size.
    const natural = measured.symbol + measured.amount;
    const fit = (measured.row - DISPLAY_GAP - CARET_ROOM) / natural;
    const fontSize =
      measured.row > 0 && natural > 0 ? Math.floor(DISPLAY_SIZE * Math.min(1, fit)) : DISPLAY_SIZE;
    const scale = fontSize / DISPLAY_SIZE;
    return (
      // The whole row focuses the amount, which is only as wide as its text.
      <Pressable
        accessible={false}
        onPress={() => input.current?.focus()}
        onLayout={measure('row')}
        className={`min-h-16 items-center justify-center ${className ?? ''}`}
      >
        {/*
          Measures the symbol and amount at full size, wider than any screen so
          nothing wraps: a text field sized to its own text cuts the last digits
          off on iOS.
        */}
        <View
          style={styles.measure}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={styles.displayText} numberOfLines={1} onLayout={measure('symbol')}>
            {symbol}
          </Text>
          <Text style={styles.displayText} numberOfLines={1} onLayout={measure('amount')}>
            {shown}
          </Text>
        </View>
        <View style={styles.displayRow} className="pb-1">
          <Text style={[styles.displayText, { fontSize }]} className="text-gray-400">
            {symbol}
          </Text>
          <TextField
            {...field}
            ref={input}
            onFocus={(event) => {
              setFocused(true);
              props.onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              props.onBlur?.(event);
            }}
            style={[
              styles.displayInput,
              { fontSize },
              measured.amount > 0 && { width: measured.amount * scale + CARET_ROOM },
            ]}
            className={invalid ? 'text-red-500' : 'text-black dark:text-white'}
          />
          <EditingUnderline focused={focused} invalid={invalid} />
        </View>
      </Pressable>
    );
  }

  return (
    <View
      className={`min-h-14 flex-row items-center gap-2 rounded-2xl border-2 bg-gray-100 px-4 dark:bg-gray-900 ${
        invalid ? 'border-red-500' : 'border-transparent'
      } ${className ?? ''}`}
    >
      <Text style={styles.text} className="text-gray-400">
        {symbol}
      </Text>
      <TextField
        {...field}
        fontSize={20}
        style={styles.input}
        className="flex-1 text-black dark:text-white"
      />
    </View>
  );
}

/** The display amount's font size while it fits. */
const DISPLAY_SIZE = 44;
/** The space between the display amount's symbol and its text. */
const DISPLAY_GAP = 8;
/** Room past the text for the caret and the iOS text field's inset. */
const CARET_ROOM = 12;

/**
 * Renders the display amount's gray underline, red while the amount is
 * invalid: it grows from the left to the full width as editing starts, and
 * shrinks back to the left as it ends, easing to a stop. With Reduce Motion
 * on, it appears and disappears at once.
 */
function EditingUnderline({ focused, invalid }: { focused: boolean; invalid: boolean }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.set(withTiming(focused ? 1 : 0, UNDERLINE_TIMING));
  }, [focused, progress]);

  // Scaled rather than resized, so it doesn't lay the row out again every frame.
  const lineStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.get() }] }));

  return (
    <View style={styles.underline}>
      <Animated.View
        testID="editing-underline"
        style={[styles.line, lineStyle]}
        className={invalid ? 'bg-red-500' : 'bg-gray-500'}
      />
    </View>
  );
}

const UNDERLINE_TIMING = { duration: 250, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

// The symbol and the amount share one font size and no line height, so they
// line up (see TextField).
const styles = StyleSheet.create({
  text: { fontSize: 20, fontWeight: '600' },
  input: { height: '100%', fontWeight: '600' },
  displayText: { fontSize: DISPLAY_SIZE, fontWeight: '700' },
  displayRow: { flexDirection: 'row', alignItems: 'center', gap: DISPLAY_GAP },
  displayInput: { fontWeight: '700', textAlign: 'center' },
  measure: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 10000,
    flexDirection: 'row',
    opacity: 0,
  },
  underline: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  // Full width, scaled from its left end.
  line: { width: '100%', height: '100%', transformOrigin: 'left' },
});
