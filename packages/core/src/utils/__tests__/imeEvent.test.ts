import { isImeKeyEvent } from '../imeEvent';

describe('isImeKeyEvent', () => {
  it('recognises every way browsers report an IME keystroke', () => {
    expect(isImeKeyEvent({ key: 'Enter', isComposing: true })).toBe(true);
    expect(isImeKeyEvent({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(true);
    // Safari: the Enter that accepts a candidate arrives after composition ended.
    expect(isImeKeyEvent({ key: 'Enter', keyCode: 229, isComposing: false })).toBe(true);
    expect(isImeKeyEvent({ key: 'Process' })).toBe(true);
  });

  it('is false for ordinary keys', () => {
    expect(isImeKeyEvent({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false } })).toBe(false);
    expect(isImeKeyEvent({ key: 'a' })).toBe(false);
  });
});
