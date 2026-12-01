import { fixedExpenseIcon, pickEmoji } from '@/domain/emoji';

describe('pickEmoji (BR-CAT-02, BR-INC-02)', () => {
  it.each([
    { name: 'one emoji', text: '☕', emoji: '☕' },
    { name: 'the last of two, so typing replaces it', text: '☕🍔', emoji: '🍔' },
    { name: 'a skin tone', text: '👍🏽', emoji: '👍🏽' },
    { name: 'a joined sequence', text: '👩‍💻', emoji: '👩‍💻' },
    { name: 'a flag', text: '🇯🇵', emoji: '🇯🇵' },
    { name: 'a keycap', text: '1️⃣', emoji: '1️⃣' },
    { name: 'an emoji after letters', text: 'ab🚗', emoji: '🚗' },
    { name: 'null for letters only', text: 'abc', emoji: null },
    { name: 'null for nothing', text: '', emoji: null },
  ])('returns $name', ({ text, emoji }) => {
    expect(pickEmoji(text)).toBe(emoji);
  });
});

describe('fixedExpenseIcon (BR-INC-02)', () => {
  it.each([
    { name: 'its own icon', icon: '🏠', shown: '🏠' },
    { name: '💰 without one', icon: null, shown: '💰' },
  ])('shows $name', ({ icon, shown }) => {
    expect(fixedExpenseIcon(icon)).toBe(shown);
  });
});
