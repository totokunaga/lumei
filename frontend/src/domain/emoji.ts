// Emoji the user types: a category's (BR-CAT-02) and a period item's icon, a
// planned income item's (BR-INC-01) or a fixed expense's (BR-INC-02).

/** The icon of a planned income item or fixed expense the user hasn't given one (BR-INC-01, BR-INC-02). */
export const DEFAULT_ITEM_ICON = '💰';

/**
 * Works out the icon a planned income item or fixed expense shows: its own,
 * or 💰 without one (BR-INC-01, BR-INC-02).
 * @param icon The stored icon, null when none was chosen or it was cleared.
 * @returns The emoji to show, e.g. "🏠", or "💰" for null.
 */
export const itemIcon = (icon: string | null): string => icon ?? DEFAULT_ITEM_ICON;

/**
 * The emoji sequences `pickEmoji` finds: a flag (two regional indicators), a
 * keycap, or a pictograph with an optional variation selector or skin tone,
 * joined to more of them by zero-width joiners (e.g. 👩‍💻). Null if the
 * JavaScript engine lacks Unicode property escapes.
 */
const EMOJI = (() => {
  const part = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?`;
  try {
    return new RegExp(
      String.raw`\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|${part}(?:\u200D${part})*`,
      'gu',
    );
  } catch {
    return null;
  }
})();

/**
 * Picks an emoji from what was typed into an emoji field, a category's
 * (BR-CAT-02) or a period item's icon (BR-INC-01, BR-INC-02): the last emoji in it,
 * so typing another one replaces it.
 * @returns The emoji, e.g. "☕" for "a☕", or null if there is none.
 */
export const pickEmoji = (text: string): string | null => {
  if (!EMOJI) {
    // Without the expression, take whatever short text was typed.
    const trimmed = text.trim();
    return trimmed && trimmed.length <= 16 ? trimmed : null;
  }
  return text.match(EMOJI)?.at(-1) ?? null;
};
