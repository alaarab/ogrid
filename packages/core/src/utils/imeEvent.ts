/** The keyboard-event fields that identify an IME keystroke. Matches DOM and React events. */
export interface ImeKeyEventLike {
  key?: string;
  keyCode?: number;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
}

/**
 * True for a keydown that belongs to an input method (Japanese, Chinese,
 * Korean...), such as the Enter that accepts a candidate. Text inputs must
 * leave these keys alone. Safari sends that Enter with `isComposing: false`
 * and keyCode 229, so both are checked.
 */
export function isImeKeyEvent(e: ImeKeyEventLike): boolean {
  return e.isComposing === true || e.nativeEvent?.isComposing === true || e.keyCode === 229 || e.key === 'Process';
}
