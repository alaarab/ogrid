import * as React from 'react';
import { PopoverSurface, type OpenPopoverEvents, type OnOpenChangeData } from '@fluentui/react-components';
import { FilterRegular } from '@fluentui/react-icons';
import type { IColumnHeaderFilterProps } from '@alaarab/ogrid-react';
import {
  useColumnHeaderFilterState,
  getColumnHeaderFilterStateParams,
  DateFilterContent,
  ConditionFilterContent,
  getPopoverContainer,
  renderFilterContent,
} from '@alaarab/ogrid-react';
import type { FilterContentRenderers } from '@alaarab/ogrid-react';
import { FocusTrapKeeper, TrapPopover } from '../focusTrap';
import { TextFilterPopover } from './TextFilterPopover';
import { MultiSelectFilterPopover } from './MultiSelectFilterPopover';
import { PeopleFilterPopover } from './PeopleFilterPopover';
import styles from './ColumnHeaderFilter.module.scss';

export type { IColumnHeaderFilterProps };

export const ColumnHeaderFilter: React.FC<IColumnHeaderFilterProps> = /* @__PURE__ */ Object.assign<React.FC<IColumnHeaderFilterProps>, { displayName: string }>(/* @__PURE__ */ React.memo((props) => {
  const {
    columnName,
    filterType,
    isSorted,
    isSortedDescending,
    sortIndex,
    onSort,
    options,
    isLoadingOptions = false,
    selectedUser,
  } = props;

  const state = useColumnHeaderFilterState(getColumnHeaderFilterStateParams(props));

  const {
    headerRef,
    popoverRef,
    isFilterOpen,
    setFilterOpen,
    hasActiveFilter,
    handlers,
  } = state;

  const {
    handlePopoverClick,
    handleInputFocus,
    handleInputMouseDown,
    handleInputClick,
    handleInputKeyDown,
  } = handlers;

  const filterBtnRef = React.useRef<HTMLButtonElement>(null);

  // Fluent-specific renderers that pass additional event propagation handlers
  const fluentRenderers: FilterContentRenderers = React.useMemo(() => ({
    renderMultiSelect: (p) => (
      <MultiSelectFilterPopover
        inputLabel={p.inputLabel}
        searchText={p.searchText}
        onSearchChange={p.onSearchChange}
        options={p.options}
        filteredOptions={p.filteredOptions}
        selected={p.selected}
        onOptionToggle={p.onOptionToggle}
        onSelectAll={p.onSelectAll}
        onClearSelection={p.onClearSelection}
        onApply={p.onApply}
        isLoading={p.isLoading}
        onPopoverClick={handlePopoverClick}
        onInputFocus={handleInputFocus}
        onInputMouseDown={handleInputMouseDown}
        onInputClick={handleInputClick}
        onInputKeyDown={handleInputKeyDown}
      />
    ),
    renderText: (p) => (
      <TextFilterPopover
        inputLabel={p.inputLabel}
        value={p.value}
        onValueChange={p.onValueChange}
        onApply={p.onApply}
        onClear={p.onClear}
        onPopoverClick={handlePopoverClick}
        onInputFocus={handleInputFocus}
        onInputMouseDown={handleInputMouseDown}
        onInputClick={handleInputClick}
        onInputKeyDown={handleInputKeyDown}
      />
    ),
    renderPeople: (p) => (
      <PeopleFilterPopover
        inputLabel={p.inputLabel}
        selectedUser={p.selectedUser}
        searchText={p.searchText}
        onSearchChange={p.onSearchChange}
        suggestions={p.suggestions}
        isLoading={p.isLoading}
        onUserSelect={p.onUserSelect}
        onClearUser={p.onClearUser}
        onPopoverClick={handlePopoverClick}
        inputRef={p.inputRef as React.RefObject<HTMLInputElement>}
      />
    ),
    renderDate: (p) => (
      // biome-ignore lint/a11y/useKeyWithClickEvents: onClick only stops propagation so clicks inside the popover do not reach the column header; inner controls are natively interactive
      // biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; inner controls are natively interactive
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; inner controls are natively interactive
      <div onClick={handlePopoverClick}>
        <DateFilterContent
          tempDateFrom={p.tempDateFrom}
          setTempDateFrom={p.setTempDateFrom}
          tempDateTo={p.tempDateTo}
          setTempDateTo={p.setTempDateTo}
          onApply={p.onApply}
          onClear={p.onClear}
          classNames={{
            popoverActions: styles.popoverActions,
            clearButton: styles.clearButton,
            applyButton: styles.applyButton,
          }}
        />
      </div>
    ),
    renderCondition: (p) => (
      // biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; inner controls are natively interactive
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; inner controls are natively interactive
      <div onClick={handlePopoverClick} onKeyDown={handleInputKeyDown}>
        <ConditionFilterContent
          {...p}
          classNames={{
            popoverActions: styles.popoverActions,
            clearButton: styles.clearButton,
            applyButton: styles.applyButton,
            select: styles.conditionControl,
            input: styles.conditionControl,
          }}
        />
      </div>
    ),
  }), [handlePopoverClick, handleInputFocus, handleInputMouseDown, handleInputClick, handleInputKeyDown]);

  return (
    <div className={styles.columnHeader} ref={headerRef as React.RefObject<HTMLDivElement>}>
      <div className={styles.headerContent}>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: mouse shortcut only; keyboard users sort from the column options menu */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: mouse shortcut only; keyboard users sort from the column options menu */}
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: mouse shortcut only; keyboard users sort from the column options menu */}
        <span
          className={styles.columnName}
          title={columnName}
          data-header-label
          data-sortable={onSort ? '' : undefined}
          onPointerDown={onSort ? handlers.handleLabelPointerDown : undefined}
          onClick={onSort ? handlers.handleLabelClick : undefined}
        >
          {columnName}
        </span>
      </div>

      <div className={styles.headerActions}>
        {isSorted && (
          <span className={styles.sortIndicator} data-sort-indicator={isSortedDescending ? 'desc' : 'asc'} aria-hidden="true">
            {isSortedDescending ? '\u25BC' : '\u25B2'}
            {sortIndex != null && <span className={styles.sortPriority} data-sort-priority={sortIndex}>{sortIndex}</span>}
          </span>
        )}
        {filterType !== 'none' && (
          <>
            <button
              ref={filterBtnRef}
              data-ogrid-filter-trigger
              type="button"
              className={`${styles.filterIcon} ${hasActiveFilter ? styles.filterActive : ''} ${isFilterOpen ? styles.filterOpen : ''}`}
              onClick={handlers.handleFilterIconClick}
              aria-label={`Filter ${columnName}${hasActiveFilter ? ', active' : ''}`}
              aria-expanded={isFilterOpen}
              aria-haspopup="dialog"
              title={`Filter ${columnName}`}
            >
              <FilterRegular />
              {hasActiveFilter && <span className={styles.filterBadge} />}
            </button>
            <FocusTrapKeeper />
            {isFilterOpen && (
              <TrapPopover
                mountNode={getPopoverContainer(headerRef.current)}
                onOpenChange={(_: OpenPopoverEvents, data: OnOpenChangeData) => { if (!data.open) setFilterOpen(false); }}
                positioning={{ target: filterBtnRef.current ?? undefined, position: 'below', align: 'start', offset: 4, overflowBoundaryPadding: 12, autoSize: 'height' }}
                // Keep collision-positioned bounds stable while opening.
                surfaceMotion={null}
              >
                <PopoverSurface
                  ref={popoverRef as React.RefObject<HTMLDivElement>}
                  className={styles.filterPopover}
                  aria-label={`Filter ${columnName}`}
                  onClick={handlers.handlePopoverClick}
                  style={{ padding: 0 }}
                >
                  <div className={styles.popoverHeader}>Filter: {columnName}</div>
                  {renderFilterContent(filterType, state, options ?? [], isLoadingOptions, selectedUser, fluentRenderers, columnName)}
                </PopoverSurface>
              </TrapPopover>
            )}
          </>
        )}
      </div>
    </div>
  );
}), { displayName: 'ColumnHeaderFilter' });
