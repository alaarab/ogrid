import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { isImeKeyEvent } from '@alaarab/ogrid-core';

/** Shared display text formatter for select and rich-select editors. */
export function getSelectDisplayText(value: unknown, formatValue?: (v: unknown) => string): string {
  if (formatValue) return formatValue(value);
  return value != null ? String(value) : '';
}

export interface UseRichSelectStateParams {
  values: unknown[];
  formatValue?: (value: unknown) => string;
  initialValue: unknown;
  onCommit: (value: unknown) => void;
  onCancel: () => void;
  /** Search text the editor opens with (the character typed on a selected cell). */
  initialSearchText?: string;
}

export interface UseRichSelectStateResult {
  searchText: string;
  setSearchText: (text: string) => void;
  filteredValues: unknown[];
  highlightedIndex: number;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  selectValue: (value: unknown) => void;
  getDisplayText: (value: unknown) => string;
}

/**
 * Manages searchable rich select editor state with keyboard navigation (arrow keys, enter, tab, escape).
 * @param params - Values, format function, initial value, and commit/cancel callbacks.
 * @returns Search text, filtered values, highlighted index, keyboard handler, and select function.
 */
export function useRichSelectState(params: UseRichSelectStateParams): UseRichSelectStateResult {
  const { values, formatValue, initialValue, onCommit, onCancel } = params;
  const [searchText, setSearchTextState] = useState(params.initialSearchText ?? '');
  // Opening with search text highlights the first match, not the current value.
  const searchingRef = useRef(!!params.initialSearchText);
  const initialIndex = searchingRef.current ? 0 : values.findIndex((v) => String(v) === String(initialValue));
  const [highlightedIndex, setHighlightedIndex] = useState(Math.max(initialIndex, 0));

  // Reset highlighted index when initialValue changes (e.g., opening editor on a different cell)
  useEffect(() => {
    if (searchingRef.current) return;
    const idx = values.findIndex((v) => String(v) === String(initialValue));
    setHighlightedIndex(Math.max(idx, 0));
  }, [initialValue, values]);

  // The highlight indexes the filtered list, so any search change restarts it at the top.
  const setSearchText = useCallback((text: string) => {
    setSearchTextState(text);
    setHighlightedIndex(0);
  }, []);

  const getDisplayText = useCallback(
    (value: unknown): string => getSelectDisplayText(value, formatValue),
    [formatValue]
  );

  const filteredValues = useMemo(() => {
    if (!searchText.trim()) return values;
    const lower = searchText.toLowerCase();
    return values.filter((v) => getDisplayText(v).toLowerCase().includes(lower));
  }, [values, searchText, getDisplayText]);

  const selectValue = useCallback(
    (value: unknown) => {
      onCommit(value);
    },
    [onCommit]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (isImeKeyEvent(e)) return;
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setHighlightedIndex((prev) => Math.min(prev + 1, filteredValues.length - 1));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setHighlightedIndex((prev) => Math.max(prev - 1, 0));
          break;
        case 'Enter':
          e.preventDefault();
          e.stopPropagation();
          if (filteredValues.length > 0 && highlightedIndex < filteredValues.length) {
            selectValue(filteredValues[highlightedIndex]);
          }
          break;
        case 'Tab':
          // Commit like Enter but let Tab bubble so the grid moves to the next cell.
          e.preventDefault();
          if (filteredValues.length > 0 && highlightedIndex < filteredValues.length) {
            selectValue(filteredValues[highlightedIndex]);
          }
          break;
        case 'Escape':
          e.preventDefault();
          e.stopPropagation();
          onCancel();
          break;
      }
    },
    [filteredValues, highlightedIndex, selectValue, onCancel]
  );

  return {
    searchText,
    setSearchText,
    filteredValues,
    highlightedIndex,
    handleKeyDown,
    selectValue,
    getDisplayText,
  };
}
