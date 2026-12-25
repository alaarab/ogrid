import * as React from 'react';
import * as Popover from '@radix-ui/react-popover';
import type { IColumnHeaderFilterProps } from '@alaarab/ogrid-react';
import {
  useColumnHeaderFilterState,
  getColumnHeaderFilterStateParams,
  renderFilterContent,
  createBaseFilterRenderers,
  getPopoverContainer,
} from '@alaarab/ogrid-react';
import type { FilterContentRenderers } from '@alaarab/ogrid-react';
import { TextFilterPopover } from './TextFilterPopover';
import { MultiSelectFilterPopover } from './MultiSelectFilterPopover';
import { PeopleFilterPopover } from './PeopleFilterPopover';
import styles from './ColumnHeaderFilter.module.scss';
import { usePortalTheme } from '../utils/usePortalTheme';

export type { IColumnHeaderFilterProps };

function FilterIcon(): React.ReactElement {
  return <span aria-hidden>{'\u25BE'}</span>;
}

const radixRenderers: FilterContentRenderers = /* @__PURE__ */ createBaseFilterRenderers(
  { MultiSelectFilterPopover, TextFilterPopover, PeopleFilterPopover },
  { popoverActions: styles.popoverActions, clearButton: styles.clearButton, applyButton: styles.applyButton },
  {
    popoverActions: styles.popoverActions,
    clearButton: styles.clearButton,
    applyButton: styles.applyButton,
    select: styles.searchInput,
    input: styles.searchInput,
  }
);

export const ColumnHeaderFilter: React.FC<IColumnHeaderFilterProps> = /* @__PURE__ */ Object.assign<React.FC<IColumnHeaderFilterProps>, { displayName: string }>(/* @__PURE__ */ React.memo((props) => {
  const {
    columnName,
    filterType,
    isSorted,
    isSortedDescending,
    sortIndex,
    onSort,
    options = [],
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
  const portalTheme = usePortalTheme(headerRef, isFilterOpen);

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
          <Popover.Root open={isFilterOpen} onOpenChange={setFilterOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                data-ogrid-filter-trigger
                className={`${styles.filterIcon} ${hasActiveFilter ? styles.filterActive : ''} ${isFilterOpen ? styles.filterOpen : ''}`}
                onClick={handlers.handleFilterIconClick}
                aria-label={`Filter ${columnName}${hasActiveFilter ? ', active' : ''}`}
                title={`Filter ${columnName}`}
              >
                <FilterIcon />
                {hasActiveFilter && <span className={styles.filterBadge} />}
              </button>
            </Popover.Trigger>
            <Popover.Portal container={getPopoverContainer(headerRef.current)}>
              <Popover.Content
                ref={popoverRef as React.RefObject<HTMLDivElement>}
                className={styles.popoverContent}
                aria-label={`Filter ${columnName}`}
                style={portalTheme}
                sideOffset={4}
                // Reserve the shared entrance animation's 4px upward travel beyond the 12px margin.
                collisionPadding={{ top: 16, right: 12, bottom: 12, left: 12 }}
                align="start"
                onOpenAutoFocus={(e: Event) => e.preventDefault()}
              >
                <div className={styles.popoverHeader}>Filter: {columnName}</div>
                {renderFilterContent(filterType, state, options ?? [], isLoadingOptions, selectedUser, radixRenderers, columnName)}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
      </div>
    </div>
  );
}), { displayName: 'ColumnHeaderFilter' });
