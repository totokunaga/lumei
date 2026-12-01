import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { pickEmoji } from '@/domain/emoji';

import { EASE_OUT } from './motion';
import { TextField } from './text-field';

const pop = { duration: 120, easing: EASE_OUT, reduceMotion: ReduceMotion.System };
const settle = { duration: 200, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

/** The emoji's font size for each circle diameter, both in points. */
const EMOJI_SIZES = { 56: 26, 96: 44 } as const;

/** Props of `EmojiField`. */
interface EmojiFieldProps {
  /** The emoji, or `''` while there is none. */
  value: string;
  /** Receives the new emoji, or `''` when the field is cleared. */
  onChange: (emoji: string) => void;
  /** The circle's diameter, in points: 96 for a category's, 56 beside a name field. */
  size: keyof typeof EMOJI_SIZES;
  /** Shown while the field is empty, e.g. "🙂". */
  placeholder: string;
  accessibilityLabel: string;
  accessibilityHint: string;
  autoFocus?: boolean;
}

/**
 * Renders a round field holding one emoji typed from the keyboard, as a
 * category's (BR-CAT-02) and a period item's icon (BR-INC-01, BR-INC-02) are. Typing
 * another emoji replaces it, other characters are ignored, and the emoji
 * grows briefly and settles back as it changes.
 */
export function EmojiField({
  value,
  onChange,
  size,
  placeholder,
  accessibilityLabel,
  accessibilityHint,
  autoFocus,
}: EmojiFieldProps) {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  return (
    <Animated.View
      style={[style, { width: size, height: size }]}
      className="items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900"
    >
      <TextField
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        value={value}
        onChangeText={(text) => {
          const next = text === '' ? '' : (pickEmoji(text) ?? value);
          if (next !== '' && next !== value) {
            scale.set(withSequence(withTiming(1.2, pop), withTiming(1, settle)));
          }
          onChange(next);
        }}
        placeholder={placeholder}
        placeholderTextColor="#9CA3AF"
        fontSize={EMOJI_SIZES[size]}
        textAlign="center"
        autoCorrect={false}
        autoFocus={autoFocus}
        caretHidden
        style={{ width: size, height: size }}
      />
    </Animated.View>
  );
}
