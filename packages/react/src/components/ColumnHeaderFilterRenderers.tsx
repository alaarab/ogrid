import type { FilterOption, MultiSelectFilterMode } from '@alaarab/ogrid-core';
/**
 * Shared filter content dispatching for ColumnHeaderFilter across all React UI packages.
 *
 * Each UI package provides framework-specific sub-filter components (TextFilterPopover,
 * MultiSelectFilterPopover, PeopleFilterPopover, date content). This utility dispatches
 * to the correct renderer based on filterType, eliminating the duplicated if/switch chain
 * that was previously in each UI package's ColumnHeaderFilter component.
 */

import * as React from 'react';
import type { ColumnFilterType } from '../types/columnTypes';
import type { UserLike } from '../types/dataGridTypes';
import type { UseColumnHeaderFilterStateResult } from '../hooks/useColumnHeaderFilterState';
import {
  ConditionFilterContent,
  DateFilterContent,
  getConditionFilterContentProps,
  type ConditionFilterClassNames,
  type ConditionFilterContentProps,
  type DateFilterClassNames,
} from './ColumnHeaderFilterContent';

/**
 * Framework-specific renderers for each filter type.
 * Each UI package maps its own sub-filter components to these slots.
 */
export interface FilterContentRenderers {
  renderMultiSelect: (props: MultiSelectRendererProps) => React.ReactNode;
  renderText: (props: TextRendererProps) => React.ReactNode;
  renderPeople: (props: PeopleRendererProps) => React.ReactNode;
  renderDate: (props: DateRendererProps) => React.ReactNode;
  /** Number / condition filters. Optional so existing renderer sets keep compiling; defaults to the unstyled ConditionFilterContent. */
  renderCondition?: (props: ConditionFilterContentProps) => React.ReactNode;
}

export interface MultiSelectRendererProps {
  /** Accessible name of the text box, from the column's name. */
  inputLabel?: string;
  searchText: string;
  onSearchChange: (value: string) => void;
  options: FilterOption[];
  filteredOptions: FilterOption[];
  selected: Set<string>;
  onOptionToggle: (option: string, checked: boolean) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onApply: () => void;
  isLoading: boolean;
}

export interface TextRendererProps {
  /** Accessible name of the text box, from the column's name. */
  inputLabel?: string;
  value: string;
  onValueChange: (value: string) => void;
  onApply: () => void;
  onClear: () => void;
}

export interface PeopleRendererProps {
  /** Accessible name of the text box, from the column's name. */
  inputLabel?: string;
  selectedUser: UserLike | undefined;
  searchText: string;
  onSearchChange: (value: string) => void;
  suggestions: UserLike[];
  isLoading: boolean;
  onUserSelect: (user: UserLike) => void;
  onClearUser: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}

export interface DateRendererProps {
  tempDateFrom: string;
  setTempDateFrom: (v: string) => void;
  tempDateTo: string;
  setTempDateTo: (v: string) => void;
  onApply: () => void;
  onClear: () => void;
}

const MULTI_SELECT_MODE_LABELS: Record<MultiSelectFilterMode, string> = {
  any: 'Any of',
  all: 'All of',
  none: 'None of',
};
const modeRowStyle: React.CSSProperties = { padding: '12px 12px 0', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, lineHeight: '16px' };
// Whole-pixel heights: a fractional row would put the virtual option list below
// on sub-pixel offsets. 44px on touch screens, like the kits' other controls.
const modeSelectStyle: React.CSSProperties = { flex: 1, minWidth: 0, font: 'inherit', boxSizing: 'border-box', height: 30 };
const coarseModeSelectStyle: React.CSSProperties = { ...modeSelectStyle, height: 44 };
const isCoarsePointer = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

/**
 * Match mode for a multi-select filter, above the option list: Any of
 * (default), None of (exclude), and All of for `multiValue` columns. Applied
 * with the options.
 */
function MultiSelectModeSelect({ modes, value, onChange, columnName }: {
  modes: readonly MultiSelectFilterMode[];
  value: MultiSelectFilterMode;
  onChange: (mode: MultiSelectFilterMode) => void;
  columnName?: string;
}): React.ReactElement | null {
  if (modes.length < 2) return null;
  return (
    <div style={modeRowStyle} data-ogrid-multiselect-mode="">
      <select
        style={isCoarsePointer() ? coarseModeSelectStyle : modeSelectStyle}
        aria-label={columnName ? `${columnName} match` : 'Match'}
        value={value}
        onChange={(e) => onChange(e.target.value as MultiSelectFilterMode)}
      >
        {modes.map((mode) => (
          <option key={mode} value={mode}>
            {MULTI_SELECT_MODE_LABELS[mode]}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Dispatches to the appropriate filter content renderer based on filterType.
 * Eliminates the duplicated if/switch chain in each UI package's ColumnHeaderFilter.
 *
 * @param filterType - The column's filter type
 * @param state - The result from useColumnHeaderFilterState
 * @param options - The filter options array (for multiSelect)
 * @param isLoadingOptions - Whether options are loading
 * @param selectedUser - The currently selected user (for people filter)
 * @param renderers - Framework-specific renderer functions
 * @returns The rendered filter content, or null for unsupported filter types
 */
export function renderFilterContent(
  filterType: ColumnFilterType,
  state: UseColumnHeaderFilterStateResult,
  options: FilterOption[] | (() => FilterOption[]) | undefined,
  isLoadingOptions: boolean,
  selectedUser: UserLike | undefined,
  renderers: FilterContentRenderers,
  columnName?: string,
): React.ReactNode {
  if (filterType === 'number' || filterType === 'condition') {
    const props = getConditionFilterContentProps(state, undefined, columnName);
    return renderers.renderCondition ? renderers.renderCondition(props) : <ConditionFilterContent {...props} />;
  }
  if (filterType === 'multiSelect') {
    const list = renderers.renderMultiSelect({
      inputLabel: columnName && `Search ${columnName} options`,
      searchText: state.searchText,
      onSearchChange: state.setSearchText,
      options: typeof options === 'function' ? state.options : options ?? [],
      filteredOptions: state.filteredOptions,
      selected: state.tempSelected,
      onOptionToggle: state.handlers.handleCheckboxChange,
      onSelectAll: state.handlers.handleSelectAll,
      onClearSelection: state.handlers.handleClearSelection,
      onApply: state.handlers.handleApplyMultiSelect,
      isLoading: isLoadingOptions,
    });
    return (
      <>
        <MultiSelectModeSelect
          modes={state.multiSelectModes}
          value={state.tempMultiSelectMode}
          onChange={state.setTempMultiSelectMode}
          columnName={columnName}
        />
        {list}
      </>
    );
  }
  if (filterType === 'text') {
    return renderers.renderText({
      inputLabel: columnName && `Filter ${columnName}`,
      value: state.tempTextValue,
      onValueChange: state.setTempTextValue,
      onApply: state.handlers.handleTextApply,
      onClear: state.handlers.handleTextClear,
    });
  }
  if (filterType === 'people') {
    return renderers.renderPeople({
      inputLabel: columnName && `Search ${columnName}`,
      selectedUser,
      searchText: state.peopleSearchText,
      onSearchChange: state.setPeopleSearchText,
      suggestions: state.peopleSuggestions,
      isLoading: state.isPeopleLoading,
      onUserSelect: state.handlers.handleUserSelect,
      onClearUser: state.handlers.handleClearUser,
      inputRef: state.peopleInputRef,
    });
  }
  if (filterType === 'date') {
    return renderers.renderDate({
      tempDateFrom: state.tempDateFrom,
      setTempDateFrom: state.setTempDateFrom,
      tempDateTo: state.tempDateTo,
      setTempDateTo: state.setTempDateTo,
      onApply: state.handlers.handleDateApply,
      onClear: state.handlers.handleDateClear,
    });
  }
  return null;
}

/**
 * Factory that creates the standard FilterContentRenderers for packages that use
 * the default prop-passthrough pattern (Radix, Material). Fluent keeps its own
 * memoized renderers because it adds extra event-propagation handlers.
 *
 * @param components - The framework-specific sub-filter popover components
 * @param dateClassNames - Optional CSS class names for the date filter buttons (used by packages with CSS modules)
 */
export function createBaseFilterRenderers(
  components: {
    MultiSelectFilterPopover: React.ComponentType<MultiSelectRendererProps>;
    TextFilterPopover: React.ComponentType<TextRendererProps>;
    PeopleFilterPopover: React.ComponentType<PeopleRendererProps>;
  },
  dateClassNames?: DateFilterClassNames,
  conditionClassNames?: ConditionFilterClassNames,
): FilterContentRenderers {
  return {
    renderCondition: (p) => <ConditionFilterContent {...p} classNames={conditionClassNames ?? dateClassNames} />,
    renderMultiSelect: (p) => <components.MultiSelectFilterPopover {...p} />,
    renderText: (p) => <components.TextFilterPopover {...p} />,
    renderPeople: (p) => <components.PeopleFilterPopover {...p} />,
    renderDate: (p) => <DateFilterContent {...p} classNames={dateClassNames} />,
  };
}
