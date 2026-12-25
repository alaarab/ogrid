import { getFilterOptionLabel, getFilterOptionValue } from '@alaarab/ogrid-core';
import type { FilterOption } from '@alaarab/ogrid-core';
/**
 * Headless SideBar component rendered by OGridLayout.
 * Contains a tab strip (toggle buttons) and a panel area (columns or filters).
 * Uses inline styles for framework-agnostic rendering.
 */
import * as React from 'react';
import { useInstanceId } from '../hooks/useInstanceId';
import type { IColumnDefinition, SideBarPanelId, IFilters, FilterValue } from '../types';

/** Describes a filterable column for the sidebar filters panel. */
export interface SideBarFilterColumn {
  columnId: string;
  name: string;
  filterField: string;
  /** The panel has controls for text, multiSelect and date filters, and leaves the others out. */
  filterType: 'text' | 'multiSelect' | 'people' | 'date' | 'number' | 'condition';
}

export interface SideBarProps {
  activePanel: SideBarPanelId | null;
  onPanelChange: (panel: SideBarPanelId | null) => void;
  panels: SideBarPanelId[];
  position: 'left' | 'right';
  // Columns panel
  columns: IColumnDefinition[];
  visibleColumns: Set<string>;
  onVisibilityChange: (columnKey: string, visible: boolean) => void;
  /** Batch-set all visible columns at once (used by Select All / Clear All). */
  onSetVisibleColumns: (columns: Set<string>) => void;
  // Filters panel
  filterableColumns: SideBarFilterColumn[];
  filters: IFilters;
  onFilterChange: (key: string, value: FilterValue | undefined) => void;
  filterOptions: Record<string, FilterOption[]>;
}

const PANEL_WIDTH = 240;
const TAB_WIDTH = 36;

/** Debounce before a sidebar text filter commits. */
const TEXT_FILTER_DEBOUNCE_MS = 250;

const PANEL_LABELS: Record<SideBarPanelId, string> = {
  columns: 'Columns',
  filters: 'Filters',
};

// --- Stable style objects (avoid re-creating on every render) ---

const tabStripBaseStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  width: TAB_WIDTH,
  background: 'var(--ogrid-header-bg, #f5f5f5)',
};
const tabStripBorderLeft: React.CSSProperties = { ...tabStripBaseStyle, borderLeft: '1px solid var(--ogrid-border, #e0e0e0)' };
const tabStripBorderRight: React.CSSProperties = { ...tabStripBaseStyle, borderRight: '1px solid var(--ogrid-border, #e0e0e0)' };

const tabButtonBase: React.CSSProperties = {
  width: TAB_WIDTH,
  height: TAB_WIDTH,
  border: 'none',
  cursor: 'pointer',
  color: 'var(--ogrid-fg, #242424)',
  fontSize: 14,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};
const tabButtonActive: React.CSSProperties = { ...tabButtonBase, background: 'var(--ogrid-bg, #fff)', fontWeight: 'bold' };
const tabButtonInactive: React.CSSProperties = { ...tabButtonBase, background: 'transparent', fontWeight: 'normal' };

const panelContainerBase: React.CSSProperties = {
  width: PANEL_WIDTH,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  background: 'var(--ogrid-bg, #fff)',
  color: 'var(--ogrid-fg, #242424)',
};
const panelContainerBorderLeft: React.CSSProperties = { ...panelContainerBase, borderLeft: '1px solid var(--ogrid-border, #e0e0e0)' };
const panelContainerBorderRight: React.CSSProperties = { ...panelContainerBase, borderRight: '1px solid var(--ogrid-border, #e0e0e0)' };

const panelHeaderStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: '8px 12px',
  borderBottom: '1px solid var(--ogrid-border, #e0e0e0)',
  fontWeight: 600,
};

const closeButtonStyle: React.CSSProperties = { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 16, color: 'var(--ogrid-fg, #242424)' };

const panelBodyStyle: React.CSSProperties = { flex: 1, overflowY: 'auto', padding: '8px 12px' };

const sideBarRootStyle: React.CSSProperties = { display: 'flex', flexDirection: 'row', flexShrink: 0 };

const buttonRowStyle: React.CSSProperties = { display: 'flex', gap: 8, marginBottom: 8 };

const actionButtonStyle: React.CSSProperties = { flex: 1, cursor: 'pointer', background: 'var(--ogrid-bg-subtle, #f3f2f1)', color: 'var(--ogrid-fg, #242424)', border: '1px solid var(--ogrid-border, #e0e0e0)', borderRadius: 4, padding: '4px 8px' };

const checkboxLabelStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0', cursor: 'pointer' };

const noFilterStyle: React.CSSProperties = { color: 'var(--ogrid-muted, #999)', fontStyle: 'italic' };

const filterGroupStyle: React.CSSProperties = { marginBottom: 12 };

const filterLabelStyle: React.CSSProperties = { fontWeight: 500, marginBottom: 4, fontSize: 13 };

const textInputStyle: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '4px 6px', background: 'var(--ogrid-bg, #fff)', color: 'var(--ogrid-fg, #242424)', border: '1px solid var(--ogrid-border, #e0e0e0)', borderRadius: 4 };

const dateContainerStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };

const dateLabelStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 };

const dateInputStyle: React.CSSProperties = { flex: 1, padding: '2px 4px', background: 'var(--ogrid-bg, #fff)', color: 'var(--ogrid-fg, #242424)', border: '1px solid var(--ogrid-border, #e0e0e0)', borderRadius: 4 };

const multiSelectContainerStyle: React.CSSProperties = { maxHeight: 120, overflowY: 'auto' };

const multiSelectLabelStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, padding: '1px 0', cursor: 'pointer', fontSize: 13 };

export function SideBar(props: SideBarProps): React.ReactElement {
  const {
    activePanel,
    onPanelChange,
    panels,
    position,
    columns,
    visibleColumns,
    onVisibilityChange,
    onSetVisibleColumns,
    filterableColumns,
    filters,
    onFilterChange,
    filterOptions,
  } = props;

  const isOpen = activePanel !== null;

  const handleTabClick = (panel: SideBarPanelId) => {
    onPanelChange(activePanel === panel ? null : panel);
  };

  const baseId = useInstanceId('ogrid-sidebar');
  const tabId = (panel: SideBarPanelId) => `${baseId}-tab-${panel}`;
  const panelId = (panel: SideBarPanelId) => `${baseId}-panel-${panel}`;

  // WAI-ARIA tabs (vertical strip): arrows/Home/End move focus; Enter/Space toggle the panel via click.
  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const index = panels.findIndex((p) => tabId(p) === e.currentTarget.id);
    if (index < 0) return;
    const last = panels.length - 1;
    const next =
      e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1;
    const target = next >= 0 ? panels[next] : undefined;
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.parentElement?.querySelector<HTMLElement>(`[id="${tabId(target)}"]`)?.focus();
  };

  const tabStripStyle = position === 'right' ? tabStripBorderLeft : tabStripBorderRight;
  const panelContainerStyle = position === 'right' ? panelContainerBorderLeft : panelContainerBorderRight;

  const tabStrip = (
    <div style={tabStripStyle} role="tablist" aria-orientation="vertical" aria-label="Side bar tabs">
      {panels.map((panel, i) => (
        <button
          key={panel}
          type="button"
          role="tab"
          id={tabId(panel)}
          aria-selected={activePanel === panel}
          aria-controls={activePanel === panel ? panelId(panel) : undefined}
          tabIndex={activePanel === panel || (activePanel === null && i === 0) ? 0 : -1}
          onKeyDown={handleTabKeyDown}
          aria-label={PANEL_LABELS[panel]}
          onClick={() => handleTabClick(panel)}
          title={PANEL_LABELS[panel]}
          style={activePanel === panel ? tabButtonActive : tabButtonInactive}
        >
          {panel === 'columns' ? '\u2261' : '\u2A65'}
        </button>
      ))}
    </div>
  );

  const panelContent = isOpen && activePanel ? (
    <div role="tabpanel" id={panelId(activePanel)} aria-labelledby={tabId(activePanel)} style={panelContainerStyle}>
      <div style={panelHeaderStyle}>
        <span>{PANEL_LABELS[activePanel]}</span>
        <button type="button" onClick={() => onPanelChange(null)} style={closeButtonStyle} aria-label="Close panel">
          &times;
        </button>
      </div>
      <div style={panelBodyStyle}>
        {activePanel === 'columns' && (
          <ColumnsPanel
            columns={columns}
            visibleColumns={visibleColumns}
            onVisibilityChange={onVisibilityChange}
            onSetVisibleColumns={onSetVisibleColumns}
          />
        )}
        {activePanel === 'filters' && (
          <FiltersPanel
            filterableColumns={filterableColumns}
            filters={filters}
            onFilterChange={onFilterChange}
            filterOptions={filterOptions}
          />
        )}
      </div>
    </div>
  ) : null;

  return (
    <aside style={sideBarRootStyle} aria-label="Side bar">
      {position === 'left' && tabStrip}
      {position === 'left' && panelContent}
      {position === 'right' && panelContent}
      {position === 'right' && tabStrip}
    </aside>
  );
}

// --- Internal sub-components ---

function ColumnsPanel(props: {
  columns: IColumnDefinition[];
  visibleColumns: Set<string>;
  onVisibilityChange: (columnKey: string, visible: boolean) => void;
  onSetVisibleColumns: (columns: Set<string>) => void;
}): React.ReactElement {
  const { columns, visibleColumns, onVisibilityChange, onSetVisibleColumns } = props;
  const allVisible = columns.every((c) => visibleColumns.has(c.columnId));

  const handleSelectAll = () => {
    const next = new Set(visibleColumns);
    columns.forEach((c) => {
      next.add(c.columnId);
    });
    onSetVisibleColumns(next);
  };
  const handleClearAll = () => {
    const next = new Set<string>();
    columns.forEach((c) => {
      if (c.required && visibleColumns.has(c.columnId)) next.add(c.columnId);
    });
    const first = columns.find((c) => visibleColumns.has(c.columnId));
    if (next.size === 0 && first) next.add(first.columnId);
    onSetVisibleColumns(next);
  };

  return (
    <>
      <div style={buttonRowStyle}>
        <button type="button" onClick={handleSelectAll} disabled={allVisible} style={actionButtonStyle}>
          Select All
        </button>
        <button type="button" onClick={handleClearAll} style={actionButtonStyle}>
          Clear All
        </button>
      </div>
      {columns.map((col) => (
        <label key={col.columnId} style={checkboxLabelStyle}>
          <input
            type="checkbox"
            checked={visibleColumns.has(col.columnId)}
            onChange={(e) => onVisibilityChange(col.columnId, e.target.checked)}
            disabled={col.required}
          />
          <span>{col.name}</span>
        </label>
      ))}
    </>
  );
}

function FiltersPanel(props: {
  filterableColumns: SideBarFilterColumn[];
  filters: IFilters;
  onFilterChange: (key: string, value: FilterValue | undefined) => void;
  filterOptions: Record<string, FilterOption[]>;
}): React.ReactElement {
  const { filterableColumns, filters, onFilterChange, filterOptions } = props;

  // The panel has no control for people, number and condition filters, so
  // don't render a label with nothing under it.
  const supportedColumns = filterableColumns.filter(({ filterType }) => filterType === 'text' || filterType === 'multiSelect' || filterType === 'date');

  if (supportedColumns.length === 0) {
    return <div style={noFilterStyle}>No filterable columns</div>;
  }

  return (
    <>
      {supportedColumns.map((col) => {
        const filterKey = col.filterField;
        const fv = filters[filterKey];
        return (
          <div key={col.columnId} style={filterGroupStyle}>
            <div style={filterLabelStyle}>{col.name}</div>
            {col.filterType === 'text' && (
              <SideBarTextFilter
                filterKey={filterKey}
                name={col.name}
                value={fv?.type === 'text' ? fv.value : ''}
                onFilterChange={onFilterChange}
              />
            )}
            {col.filterType === 'date' && (
              <div style={dateContainerStyle}>
                <label style={dateLabelStyle}>
                  From:
                  <input
                    type="date"
                    value={fv?.type === 'date' ? (fv.value.from ?? '') : ''}
                    onChange={(e) => {
                      const from = e.target.value || undefined;
                      const existingValue = fv?.type === 'date' ? fv.value : {};
                      const to = existingValue.to;
                      onFilterChange(filterKey, from || to ? { type: 'date', value: { from, to } } : undefined);
                    }}
                    aria-label={`${col.name} from date`}
                    style={dateInputStyle}
                  />
                </label>
                <label style={dateLabelStyle}>
                  To:
                  <input
                    type="date"
                    value={fv?.type === 'date' ? (fv.value.to ?? '') : ''}
                    onChange={(e) => {
                      const to = e.target.value || undefined;
                      const existingValue = fv?.type === 'date' ? fv.value : {};
                      const from = existingValue.from;
                      onFilterChange(filterKey, from || to ? { type: 'date', value: { from, to } } : undefined);
                    }}
                    aria-label={`${col.name} to date`}
                    style={dateInputStyle}
                  />
                </label>
              </div>
            )}
            {col.filterType === 'multiSelect' && (
              <SideBarValues
                name={col.name}
                options={filterOptions[filterKey] ?? NO_OPTIONS}
                filter={fv?.type === 'multiSelect' ? fv : undefined}
                onChange={(filter) => onFilterChange(filterKey, filter)}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

const NO_OPTIONS: FilterOption[] = [];
/** How many values are drawn at first, and again each time somebody scrolls to the end of them. */
const VALUES_AT_A_TIME = 100;

type MultiSelectValue = Extract<FilterValue, { type: 'multiSelect' }>;

/** The values of a column, to choose from. */
function SideBarValues({ name, options, filter, onChange }: {
  name: string;
  options: FilterOption[];
  filter: MultiSelectValue | undefined;
  onChange: (filter: MultiSelectValue | undefined) => void;
}): React.ReactElement {
  const [count, setCount] = React.useState(VALUES_AT_A_TIME);
  const current = filter?.value ?? [];
  const selected = new Set(current);
  const handleScroll = ({ currentTarget: box }: React.UIEvent<HTMLElement>) => {
    if (count < options.length && box.scrollTop + 2 * box.clientHeight >= box.scrollHeight) setCount(count + VALUES_AT_A_TIME);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would introduce default border/padding and change the panel layout; role="group" on a styled div is intentional
    <div style={multiSelectContainerStyle} role="group" aria-label={`${name} options`} onScroll={handleScroll}>
      {options.slice(0, count).map((opt) => {
        const value = getFilterOptionValue(opt);
        return (
          <label key={value} style={multiSelectLabelStyle}>
            <input
              type="checkbox"
              checked={selected.has(value)}
              onChange={(e) => {
                const next = e.target.checked ? [...current, value] : current.filter((v) => v !== value);
                // Keep the match mode (None of / All of) set from the column header.
                onChange(next.length > 0 ? { type: 'multiSelect', value: next, ...(filter?.mode ? { mode: filter.mode } : {}) } : undefined);
              }}
            />
            <span>{getFilterOptionLabel(opt)}</span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * Sidebar text filter input. Keeps a local draft so typing stays responsive and
 * only commits a trimmed value after the debounce, instead of re-filtering (and
 * resetting the page) on every keystroke.
 */
function SideBarTextFilter(props: {
  filterKey: string;
  name: string;
  value: string;
  onFilterChange: (key: string, value: FilterValue | undefined) => void;
}): React.ReactElement {
  const { filterKey, name, value, onFilterChange } = props;
  const [draft, setDraft] = React.useState(value);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestRef = React.useRef({ value, onFilterChange });
  latestRef.current = { value, onFilterChange };

  // Reflect external changes (e.g. Clear all filters) back into the input. Keep
  // the draft when it only differs by whitespace from the committed value.
  React.useEffect(() => {
    setDraft((prev) => (prev.trim() === value ? prev : value));
  }, [value]);

  React.useEffect(() => () => clearTimeout(timerRef.current), []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setDraft(next);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const trimmed = next.trim();
      if (trimmed === latestRef.current.value) return;
      latestRef.current.onFilterChange(filterKey, trimmed ? { type: 'text', value: trimmed } : undefined);
    }, TEXT_FILTER_DEBOUNCE_MS);
  };

  return (
    <input
      type="text"
      value={draft}
      onChange={handleChange}
      placeholder={`Filter ${name}...`}
      aria-label={`Filter ${name}`}
      style={textInputStyle}
    />
  );
}
