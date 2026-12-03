import type { Ref } from 'react';
import { StyleSheet, TextInput, type TextInputInstance, type TextInputProps } from 'react-native';

/** Props of `TextField`: a `TextInput`'s, plus the font size. */
interface TextFieldProps extends TextInputProps {
  /**
   * The text's size in points: 16 like Tailwind's text-base, 18 like
   * text-lg; 26 for a period item's icon, and 44 for a category's emoji
   * (`EmojiField`) and a sheet's headline amount (`AmountInput`).
   */
  fontSize?: 16 | 18 | 20 | 26 | 44;
  ref?: Ref<TextInputInstance>;
}

/**
 * Renders a text field with its text centred vertically. Set the font size
 * here rather than with a Tailwind text-* class: those also set a line
 * height, and on iOS a text field with one draws its text below the middle.
 */
export function TextField({ fontSize = 16, style, ...props }: TextFieldProps) {
  return <TextInput {...props} style={[styles.field, { fontSize }, style]} />;
}

const styles = StyleSheet.create({
  field: { paddingVertical: 0, textAlignVertical: 'center' },
});
