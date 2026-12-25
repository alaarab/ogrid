import type { FilterOption, MultiSelectFilterMode } from '@alaarab/ogrid-core';
const POPOVER_FOCUSABLE =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"]):not([data-tabster-dummy])';

/**
 * Headless column header filter state and handlers for Fluent, Material, and Radix.
 * UI packages use this hook and render only presentation (popover, inputs, buttons).
 * Composes 4 sub-hooks for each filter type's state management.
 */

import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  type RefObject,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { ColumnFilterType, IDateFilterValue } from '../types/columnTypes';
import type { UserLike } from '../types/dataGridTypes';
import { useTextFilterState } from './useTextFilterState';
import { useMultiSelectFilterState } from './useMultiSelectFilterState';
import { usePeopleFilterState } from './usePeopleFilterState';
import { useDateFilterState } from './useDateFilterState';
import { useConditionFilterState } from './useConditionFilterState';
import type { ConditionDraft } from './useConditionFilterState';
import type { ConditionFilterKind, IConditionFilterValue } from '@alaarab/ogrid-core';
import { activeElementOf, targetOf } from '../utils/domScope';

/** Pointer travel (px) between press and click above which a header click is a drag, not a sort. */
const SORT_CLICK_SLOP = 5;

const EMPTY_OPTIONS: string[] = [];

const DEFAULT_MULTI_SELECT_MODES: readonly MultiSelectFilterMode[] = ['any', 'none'];

export interface UseColumnHeaderFilterStateParams {
  filterType: ColumnFilterType;
  onSort?: (options?: { additive?: boolean }) => void;
  selectedValues?: string[];
  /** Multi-select: apply the chosen options, and how they match (`any` when omitted). */
  onFilterChange?: (values: string[], mode?: MultiSelectFilterMode) => void;
  /** Multi-select: how the applied options match. */
  multiSelectMode?: MultiSelectFilterMode;
  /** Multi-select: the match modes offered (Any of / None of, plus All of for `multiValue` columns). */
  multiSelectModes?: readonly MultiSelectFilterMode[];
  /** Multi-select: the options, or a function that gives them when the filter opens. */
  options?: FilterOption[] | (() => FilterOption[]);
  isLoadingOptions?: boolean;
  textValue?: string;
  onTextChange?: (value: string) => void;
  selectedUser?: UserLike;
  onUserChange?: (user: UserLike | undefined) => void;
  peopleSearch?: (query: string) => Promise<UserLike[]>;
  dateValue?: IDateFilterValue;
  onDateChange?: (value: IDateFilterValue | undefined) => void;
  conditionKind?: ConditionFilterKind;
  conditionValue?: IConditionFilterValue;
  onConditionChange?: (value: IConditionFilterValue | undefined) => void;
}

export interface UseColumnHeaderFilterStateResult {
  /** Multi-select match mode chosen in the open popover (applied with the options). */
  tempMultiSelectMode: MultiSelectFilterMode;
  setTempMultiSelectMode: (mode: MultiSelectFilterMode) => void;
  /** Match modes the multi-select popover offers. */
  multiSelectModes: readonly MultiSelectFilterMode[];
  headerRef: RefObject<HTMLDivElement | null>;
  popoverRef: RefObject<HTMLDivElement | null>;
  peopleInputRef: RefObject<HTMLInputElement | null>;
  isFilterOpen: boolean;
  setFilterOpen: (open: boolean) => void;
  tempSelected: Set<string>;
  setTempSelected: Dispatch<SetStateAction<Set<string>>>;
  tempTextValue: string;
  setTempTextValue: (v: string) => void;
  searchText: string;
  setSearchText: (v: string) => void;
  debouncedSearchText: string;
  /** Multi-select: all options. Empty while the filter is closed if a function gives them. */
  options: FilterOption[];
  filteredOptions: FilterOption[];
  peopleSuggestions: UserLike[];
  isPeopleLoading: boolean;
  peopleSearchText: string;
  setPeopleSearchText: (v: string) => void;
  tempDateFrom: string;
  setTempDateFrom: (v: string) => void;
  tempDateTo: string;
  setTempDateTo: (v: string) => void;
  conditionKind: ConditionFilterKind;
  conditionDrafts: [ConditionDraft, ConditionDraft];
  setConditionDraft: (index: 0 | 1, patch: Partial<ConditionDraft>) => void;
  conditionJoin: 'and' | 'or';
  setConditionJoin: (join: 'and' | 'or') => void;
  hasActiveFilter: boolean;
  popoverPosition: { top: number; left: number } | null;
  handlers: {
    handleFilterIconClick: (e: React.MouseEvent) => void;
    handleApplyMultiSelect: () => void;
    handleTextApply: () => void;
    handleTextClear: () => void;
    handleUserSelect: (user: UserLike) => void;
    handleClearUser: () => void;
    handleCheckboxChange: (option: string, checked: boolean) => void;
    handleSelectAll: () => void;
    handleClearSelection: () => void;
    handlePopoverClick: (e: React.MouseEvent) => void;
    handleInputFocus: (e: React.FocusEvent) => void;
    handleInputMouseDown: (e: React.MouseEvent) => void;
    handleInputClick: (e: React.MouseEvent) => void;
    handleInputKeyDown: (e: React.KeyboardEvent) => void;
    handleDateApply: () => void;
    handleDateClear: () => void;
    handleSortClick: (e: React.MouseEvent) => void;
    handleConditionApply: () => void;
    handleConditionClear: () => void;
    /** Header label press: remembers where it started (a drag isn't a click) and blocks Shift text selection. */
    handleLabelPointerDown: (e: React.PointerEvent) => void;
    /** Header label click: sorts; Shift+click adds or cycles a sort level. */
    handleLabelClick: (e: React.MouseEvent) => void;
  };
}

export function useColumnHeaderFilterState(
  params: UseColumnHeaderFilterStateParams
): UseColumnHeaderFilterStateResult {
  const {
    filterType,
    onSort,
    selectedValues,
    onFilterChange,
    multiSelectMode,
    multiSelectModes,
    options,
    textValue = '',
    onTextChange,
    selectedUser,
    onUserChange,
    peopleSearch,
    dateValue,
    onDateChange,
    conditionKind,
    conditionValue,
    onConditionChange,
  } = params;

  const safeSelectedValues = selectedValues ?? EMPTY_OPTIONS;

  // Shared state
  const headerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [isFilterOpen, setFilterOpen] = useState(false);
  const [popoverPosition, setPopoverPosition] = useState<{ top: number; left: number } | null>(null);

  const optionList = typeof options !== 'function' ? options ?? EMPTY_OPTIONS : isFilterOpen ? options() : EMPTY_OPTIONS;

  // Compose sub-hooks for each filter type
  const textFilterState = useTextFilterState({
    textValue,
    onTextChange,
    isFilterOpen,
  });

  const multiSelectFilterState = useMultiSelectFilterState({
    selectedValues,
    onFilterChange,
    mode: multiSelectMode,
    options: optionList,
    isFilterOpen,
  });

  const peopleFilterState = usePeopleFilterState({
    selectedUser,
    onUserChange,
    peopleSearch,
    isFilterOpen,
    filterType,
  });

  const dateFilterState = useDateFilterState({
    dateValue,
    onDateChange,
    isFilterOpen,
  });

  const conditionFilterState = useConditionFilterState({
    conditionKind,
    conditionValue,
    onConditionChange,
    isFilterOpen,
  });

  // Close popover resets position
  useEffect(() => {
    if (!isFilterOpen) {
      setPopoverPosition(null);
    }
  }, [isFilterOpen]);

  // Keyboard access: on open, move focus into the popover (it is portaled to
  // the end of <body>, so Tab from the trigger would otherwise skip it); on
  // close, return focus to the trigger unless the user moved it elsewhere.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isFilterOpen) {
      wasOpenRef.current = true;
      // After the popover mounts (and after the people filter's own focus).
      const id = window.setTimeout(() => {
        const pop = popoverRef.current;
        if (!pop || pop.contains(activeElementOf(pop))) return;
        pop.querySelector<HTMLElement>(POPOVER_FOCUSABLE)?.focus({ preventScroll: true });
      }, 60);
      return () => window.clearTimeout(id);
    }
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    const header = headerRef.current;
    const active = activeElementOf(header);
    // Lost focus is on <body>, or on the grid when that has already taken it back.
    if (!active || active.contains(header) || popoverRef.current?.contains(active)) {
      header
        ?.querySelector<HTMLElement>('[data-ogrid-filter-trigger]')
        ?.focus({ preventScroll: true });
    }
  }, [isFilterOpen]);

  // Click outside and Escape to close
  useEffect(() => {
    if (!isFilterOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = targetOf(e);
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        headerRef.current &&
        !headerRef.current.contains(target)
      ) {
        setFilterOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        setFilterOpen(false);
      }
    };
    const page = headerRef.current?.ownerDocument ?? document;
    const timeoutId = setTimeout(() => page.addEventListener('mousedown', handleClickOutside), 0);
    page.addEventListener('keydown', handleKeyDown, true);
    return () => {
      clearTimeout(timeoutId);
      page.removeEventListener('mousedown', handleClickOutside);
      page.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isFilterOpen]);

  // Shared handlers
  const handleFilterIconClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setFilterOpen((prev) => {
      if (!prev && headerRef.current) {
        const rect = headerRef.current.getBoundingClientRect();
        setPopoverPosition({ top: rect.bottom + 4, left: rect.left });
      }
      return !prev;
    });
  }, []);

  const handleSortClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onSort?.();
    },
    [onSort]
  );

  const labelPressRef = useRef<{ x: number; y: number } | null>(null);
  const handleLabelPointerDown = useCallback((e: React.PointerEvent) => {
    labelPressRef.current = { x: e.clientX, y: e.clientY };
    if (e.shiftKey) e.preventDefault();
  }, []);
  const handleLabelClick = useCallback(
    (e: React.MouseEvent) => {
      const press = labelPressRef.current;
      labelPressRef.current = null;
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= SORT_CLICK_SLOP) return;
      if (!onSort) return;
      e.stopPropagation();
      if (e.shiftKey) onSort({ additive: true });
      else onSort();
    },
    [onSort]
  );

  // Destructure stable callbacks from sub-hooks before using as deps
  const { handleApplyMultiSelect: _applyMultiSelect } = multiSelectFilterState;
  const { handleTextApply: _textApply, handleTextClear: _textClear } = textFilterState;
  const { handleUserSelect: _userSelect, handleClearUser: _clearUser } = peopleFilterState;
  const { handleDateApply: _dateApply } = dateFilterState;

  // Wrap sub-hook handlers to close popover
  const handleApplyMultiSelect = useCallback(() => {
    _applyMultiSelect();
    setFilterOpen(false);
  }, [_applyMultiSelect]);

  const handleTextApply = useCallback(() => {
    _textApply();
    setFilterOpen(false);
  }, [_textApply]);

  // Clear immediately commits an empty value and closes the popover (no 2-step clear required)
  const handleTextClear = useCallback(() => {
    _textClear();
    onTextChange?.('');
    setFilterOpen(false);
  }, [_textClear, onTextChange]);

  const handleUserSelect = useCallback(
    (user: UserLike) => {
      _userSelect(user);
      setFilterOpen(false);
    },
    [_userSelect]
  );

  const handleClearUser = useCallback(() => {
    _clearUser();
    setFilterOpen(false);
  }, [_clearUser]);

  const handleDateApply = useCallback(() => {
    _dateApply();
    setFilterOpen(false);
  }, [_dateApply]);

  const { handleConditionApply: _conditionApply, handleConditionClear: _conditionClear } = conditionFilterState;
  const handleConditionApply = useCallback(() => {
    _conditionApply();
    setFilterOpen(false);
  }, [_conditionApply]);
  const handleConditionClear = useCallback(() => {
    _conditionClear();
    setFilterOpen(false);
  }, [_conditionClear]);

  // Event propagation stoppers
  const handlePopoverClick = useCallback((e: React.MouseEvent) => e.stopPropagation(), []);
  const handleInputFocus = useCallback((e: React.FocusEvent) => e.stopPropagation(), []);
  const handleInputMouseDown = useCallback((e: React.MouseEvent) => e.stopPropagation(), []);
  const handleInputClick = useCallback((e: React.MouseEvent) => e.stopPropagation(), []);
  const handleInputKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' && e.key !== 'Esc') e.stopPropagation();
  }, []);

  // Compute hasActiveFilter from all sub-hooks
  const hasActiveFilter = useMemo(() => {
    if (filterType === 'multiSelect') return safeSelectedValues.length > 0;
    if (filterType === 'text') return !!textValue.trim();
    if (filterType === 'people') return !!selectedUser;
    if (filterType === 'date') return !!(dateValue?.from || dateValue?.to);
    if (filterType === 'number' || filterType === 'condition') return (conditionValue?.conditions.length ?? 0) > 0;
    return false;
  }, [filterType, safeSelectedValues, textValue, selectedUser, dateValue, conditionValue]);

  return {
    headerRef,
    popoverRef,
    peopleInputRef: peopleFilterState.peopleInputRef,
    isFilterOpen,
    setFilterOpen,
    tempSelected: multiSelectFilterState.tempSelected,
    setTempSelected: multiSelectFilterState.setTempSelected,
    tempTextValue: textFilterState.tempTextValue,
    setTempTextValue: textFilterState.setTempTextValue,
    searchText: multiSelectFilterState.searchText,
    setSearchText: multiSelectFilterState.setSearchText,
    debouncedSearchText: multiSelectFilterState.debouncedSearchText,
    options: optionList,
    filteredOptions: multiSelectFilterState.filteredOptions,
    tempMultiSelectMode: multiSelectFilterState.tempMode,
    setTempMultiSelectMode: multiSelectFilterState.setTempMode,
    multiSelectModes: multiSelectModes ?? DEFAULT_MULTI_SELECT_MODES,
    peopleSuggestions: peopleFilterState.peopleSuggestions,
    isPeopleLoading: peopleFilterState.isPeopleLoading,
    peopleSearchText: peopleFilterState.peopleSearchText,
    setPeopleSearchText: peopleFilterState.setPeopleSearchText,
    tempDateFrom: dateFilterState.tempDateFrom,
    setTempDateFrom: dateFilterState.setTempDateFrom,
    tempDateTo: dateFilterState.tempDateTo,
    setTempDateTo: dateFilterState.setTempDateTo,
    conditionKind: conditionFilterState.conditionKind,
    conditionDrafts: conditionFilterState.conditionDrafts,
    setConditionDraft: conditionFilterState.setConditionDraft,
    conditionJoin: conditionFilterState.conditionJoin,
    setConditionJoin: conditionFilterState.setConditionJoin,
    hasActiveFilter,
    popoverPosition,
    handlers: {
      handleFilterIconClick,
      handleApplyMultiSelect,
      handleTextApply,
      handleTextClear,
      handleUserSelect,
      handleClearUser,
      handleDateApply,
      handleDateClear: dateFilterState.handleDateClear,
      handleCheckboxChange: multiSelectFilterState.handleCheckboxChange,
      handleSelectAll: multiSelectFilterState.handleSelectAll,
      handleClearSelection: multiSelectFilterState.handleClearSelection,
      handlePopoverClick,
      handleInputFocus,
      handleInputMouseDown,
      handleInputClick,
      handleInputKeyDown,
      handleSortClick,
      handleConditionApply,
      handleConditionClear,
      handleLabelPointerDown,
      handleLabelClick,
    },
  };
}
