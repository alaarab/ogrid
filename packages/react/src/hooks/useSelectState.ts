import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useLatestRef } from './useLatestRef';
import { getSelectDisplayText } from './useRichSelectState';

export interface UseSelectStateParams {
  values: unknown[];
  formatValue?: (value: unknown) => string;
  initialValue: unknown;
  onCommit: (value: unknown) => void;
  onCancel: () => void;
}

export interface UseSelectStateResult {
  /** -1 while the current value is not one of the choices. */
  highlightedIndex: number;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  selectValue: (value: unknown) => void;
  getDisplayText: (value: unknown) => string;
  dropdownRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Manages select editor state with keyboard navigation (arrow keys, enter, escape).
 * Simpler than useRichSelectState  -  no search, just a dropdown list.
 */
export function useSelectState(params: UseSelectStateParams): UseSelectStateResult {
  const { values, formatValue, initialValue, onCommit, onCancel } = params;
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const getDisplayText = useCallback(
    (value: unknown): string => getSelectDisplayText(value, formatValue),
    [formatValue]
  );

  // Start highlighted on current value
  const currentIndex = values.findIndex((v) => String(v) === String(initialValue));
  const [highlightedIndex, setHighlightedIndex] = useState(currentIndex);

  // Compare the choices themselves: apps often pass a new array on every render.
  const choices = useMemo(() => values.map(String).join('\n'), [values]);
  const valuesRef = useLatestRef(values);
  // Reset highlighted index when initialValue or the choices change (e.g., opening editor on a different cell)
  // biome-ignore lint/correctness/useExhaustiveDependencies: choices stands for the contents of valuesRef
  useEffect(() => {
    setHighlightedIndex(valuesRef.current.findIndex((v) => String(v) === String(initialValue)));
  }, [initialValue, choices, valuesRef]);

  // Scroll highlighted option into view
  useEffect(() => {
    const dropdown = dropdownRef.current;
    if (!dropdown) return;
    const highlighted = dropdown.children[highlightedIndex] as HTMLElement | undefined;
    highlighted?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex]);

  const selectValue = useCallback(
    (value: unknown) => {
      onCommit(value);
    },
    [onCommit]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Enter and Tab without a move keep the value, also one that is not a choice.
      const commitHighlighted = () => {
        if (highlightedIndex === currentIndex) selectValue(initialValue);
        else if (highlightedIndex < values.length) selectValue(values[highlightedIndex]);
      };
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setHighlightedIndex((prev) => Math.min(prev + 1, values.length - 1));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setHighlightedIndex((prev) => Math.max(prev - 1, 0));
          break;
        case 'Enter':
          e.preventDefault();
          e.stopPropagation();
          commitHighlighted();
          break;
        case 'Tab':
          e.preventDefault();
          commitHighlighted();
          break;
        case 'Escape':
          e.preventDefault();
          e.stopPropagation();
          onCancel();
          break;
      }
    },
    [values, highlightedIndex, currentIndex, initialValue, selectValue, onCancel]
  );

  return {
    highlightedIndex,
    handleKeyDown,
    selectValue,
    getDisplayText,
    dropdownRef,
  };
}
