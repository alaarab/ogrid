/**
 * Shared OGrid tests for multi-level sorting (header click, Shift+click,
 * "Add to sort", sortModel props, data sources) and number/condition filters.
 * Each UI package calls createSortFilterTests(OGrid).
 */
import * as React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import type { IColumnDef, IDataSource, IFetchParams, IFilters, IOGridProps, ISortModelItem } from '../types';

export interface SortFilterRow {
  id: number;
  name: string;
  dept: string;
  score: number | null;
}

const rows: SortFilterRow[] = [
  { id: 1, name: 'Alice', dept: 'Sales', score: 70 },
  { id: 2, name: 'Bob', dept: 'Eng', score: 90 },
  { id: 3, name: 'Cara', dept: 'Sales', score: 85 },
  { id: 4, name: 'Dan', dept: 'Eng', score: 60 },
  { id: 5, name: 'Eve', dept: 'Ops', score: null },
];

const columns: IColumnDef<SortFilterRow>[] = [
  {
    columnId: 'name',
    name: 'Name',
    sortable: true,
    filterable: { type: 'condition' },
    renderCell: (item) => <span data-testid="sf-name">{item.name}</span>,
  },
  { columnId: 'dept', name: 'Dept', sortable: true },
  { columnId: 'score', name: 'Score', type: 'numeric', sortable: true, filterable: { type: 'number' } },
];

type Props = IOGridProps<SortFilterRow>;

export function createSortFilterTests(OGrid: React.ComponentType<Props>): void {
  function renderGrid(overrides: Partial<Props> = {}) {
    const props = {
      data: rows,
      columns,
      getRowId: (r: SortFilterRow) => r.id,
      defaultPageSize: 25,
      defaultSortBy: '',
      ...overrides,
    } as Props;
    return render(<OGrid {...props} />);
  }

  const names = () => screen.queryAllByTestId('sf-name').map((el) => el.textContent);
  const label = (container: HTMLElement, columnId: string) => {
    const el = container.querySelector(`th[data-column-id="${columnId}"] [data-header-label]`);
    if (!el) throw new Error(`no header label for ${columnId}`);
    return el as HTMLElement;
  };
  const priorities = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('th[data-column-id]'))
      .filter((th) => th.querySelector('[data-sort-priority]'))
      .map((th) => `${th.getAttribute('data-column-id')}:${th.querySelector('[data-sort-priority]')?.textContent}`);

  describe('multi-level sort', () => {
    it('a header label click sorts ascending, a second click descending', () => {
      const { container } = renderGrid();
      fireEvent.click(label(container, 'score'));
      expect(names()).toEqual(['Eve', 'Dan', 'Alice', 'Cara', 'Bob']);
      fireEvent.click(label(container, 'score'));
      expect(names()).toEqual(['Bob', 'Cara', 'Alice', 'Dan', 'Eve']);
      expect(container.querySelector('th[data-column-id="score"]')?.getAttribute('aria-sort')).toBe('descending');
    });

    it('Shift+click adds a secondary level with priority numbers; a plain click resets to one level', () => {
      const onSortModelChange = jest.fn();
      const { container } = renderGrid({ onSortModelChange });
      fireEvent.click(label(container, 'dept'));
      expect(priorities(container)).toEqual([]);
      fireEvent.click(label(container, 'score'), { shiftKey: true });
      // Eng (Dan 60, Bob 90), Ops (Eve), Sales (Alice 70, Cara 85)
      expect(names()).toEqual(['Dan', 'Bob', 'Eve', 'Alice', 'Cara']);
      expect(priorities(container)).toEqual(['dept:1', 'score:2']);
      expect(onSortModelChange).toHaveBeenLastCalledWith([
        { field: 'dept', direction: 'asc' },
        { field: 'score', direction: 'asc' },
      ]);

      // Shift+click again flips that level only.
      fireEvent.click(label(container, 'score'), { shiftKey: true });
      expect(names()).toEqual(['Bob', 'Dan', 'Eve', 'Cara', 'Alice']);
      // Primary keeps aria-sort; the secondary level is visual only.
      expect(container.querySelector('th[data-column-id="dept"]')?.getAttribute('aria-sort')).toBe('ascending');

      fireEvent.click(label(container, 'name'));
      expect(priorities(container)).toEqual([]);
      expect(names()).toEqual(['Alice', 'Bob', 'Cara', 'Dan', 'Eve']);
      expect(onSortModelChange).toHaveBeenLastCalledWith([{ field: 'name', direction: 'asc' }]);
    });

    it('the hidden-column gap marker and column-letter selection do not sort', () => {
      const onSortModelChange = jest.fn();
      const { container } = renderGrid({
        onSortModelChange,
        allowHiding: true,
        cellReferences: true,
        visibleColumns: new Set(['name', 'score']),
      });
      const marker = screen.getByRole('button', { name: /Unhide hidden column/ });
      fireEvent.pointerDown(marker);
      fireEvent.click(marker);
      const letter = container.querySelector('th[data-col-header-index="1"]') as HTMLElement;
      fireEvent.pointerDown(letter);
      fireEvent.click(letter);
      expect(onSortModelChange).not.toHaveBeenCalled();
      expect(names()).toEqual(['Alice', 'Bob', 'Cara', 'Dan', 'Eve']);
      // The label itself still sorts.
      fireEvent.click(label(container, 'score'));
      expect(onSortModelChange).toHaveBeenCalledTimes(1);
    });

    it('"Add to sort" in the column menu appends a level', () => {
      const { container } = renderGrid({ defaultSortBy: 'dept' });
      fireEvent.click(screen.getByRole('button', { name: 'Score column options' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Add to sort' }));
      expect(priorities(container)).toEqual(['dept:1', 'score:2']);
      expect(names()).toEqual(['Dan', 'Bob', 'Eve', 'Alice', 'Cara']);
    });

    it('a sorted column\'s menu has no "Add to sort"', () => {
      renderGrid({ defaultSortBy: 'dept' });
      fireEvent.click(screen.getByRole('button', { name: 'Dept column options' }));
      expect(screen.queryByRole('menuitem', { name: 'Add to sort' })).toBeNull();
    });

    it('a controlled sortModel drives the order and reports changes', () => {
      const onSortModelChange = jest.fn();
      const onSortChange = jest.fn();
      const model: ISortModelItem[] = [{ field: 'dept', direction: 'desc' }, { field: 'score', direction: 'desc' }];
      const { container } = renderGrid({ sortModel: model, onSortModelChange, onSortChange });
      expect(names()).toEqual(['Cara', 'Alice', 'Eve', 'Bob', 'Dan']);
      expect(priorities(container)).toEqual(['dept:1', 'score:2']);
      fireEvent.click(label(container, 'name'), { shiftKey: true });
      expect(onSortModelChange).toHaveBeenLastCalledWith([...model, { field: 'name', direction: 'asc' }]);
      expect(onSortChange).toHaveBeenLastCalledWith({ field: 'dept', direction: 'desc' });
      // Controlled: nothing moves until the host passes the new model.
      expect(names()).toEqual(['Cara', 'Alice', 'Eve', 'Bob', 'Dan']);
    });

    it('defaultSortModel seeds a multi-level sort', () => {
      renderGrid({ defaultSortModel: [{ field: 'dept', direction: 'asc' }, { field: 'name', direction: 'desc' }] });
      expect(names()).toEqual(['Dan', 'Bob', 'Eve', 'Cara', 'Alice']);
    });

    it('passes every sort level and condition filters to a data source', async () => {
      const calls: IFetchParams[] = [];
      const dataSource: IDataSource<SortFilterRow> = {
        fetchPage: async (params) => {
          calls.push(params);
          return { items: rows, totalCount: rows.length };
        },
      };
      const filters: IFilters = {
        score: { type: 'condition', value: { kind: 'number', conditions: [{ operator: 'greaterThan', value: 65 }] } },
      };
      const props = {
        dataSource,
        columns,
        getRowId: (r: SortFilterRow) => r.id,
        defaultSortModel: [{ field: 'dept', direction: 'asc' }, { field: 'score', direction: 'desc' }],
        filters,
      } as Props;
      render(<OGrid {...props} />);
      await waitFor(() => expect(calls.length).toBeGreaterThan(0));
      const last = calls[calls.length - 1] as IFetchParams;
      expect(last.sort).toEqual({ field: 'dept', direction: 'asc' });
      expect(last.sortModel).toEqual([{ field: 'dept', direction: 'asc' }, { field: 'score', direction: 'desc' }]);
      expect(last.filters).toEqual(filters);
    });
  });

  describe('number and condition filters', () => {
    const openFilter = (name: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Filter ${name}(, active)?$`) }));
    const popover = () => {
      const select = screen.getByRole('combobox', { name: /condition 1$/i });
      return within(select.closest('[data-ogrid-condition]')?.parentElement?.parentElement as HTMLElement);
    };

    it('filters by a number condition, marks the filter active, and clears', () => {
      const onFiltersChange = jest.fn();
      renderGrid({ onFiltersChange });
      const trigger = screen.getByRole('button', { name: 'Filter Score' });
      const inactiveClass = trigger.className;
      openFilter('Score');
      fireEvent.change(screen.getByRole('combobox', { name: 'Score condition 1' }), { target: { value: 'greaterThanOrEqual' } });
      fireEvent.change(screen.getByRole('spinbutton', { name: 'Score condition 1 value' }), { target: { value: '85' } });
      fireEvent.click(popover().getByRole('button', { name: 'Apply' }));
      expect(names()).toEqual(['Bob', 'Cara']);
      expect(onFiltersChange).toHaveBeenLastCalledWith({
        score: { type: 'condition', value: { kind: 'number', conditions: [{ operator: 'greaterThanOrEqual', value: 85 }] } },
      });
      expect(screen.getByRole('button', { name: 'Filter Score, active' }).className).not.toBe(inactiveClass);

      openFilter('Score');
      fireEvent.click(popover().getByRole('button', { name: 'Clear' }));
      expect(names()).toHaveLength(5);
      expect(onFiltersChange).toHaveBeenLastCalledWith({});
    });

    it('combines two conditions with OR, and supports between and blanks', () => {
      renderGrid();
      openFilter('Score');
      fireEvent.change(screen.getByRole('combobox', { name: 'Score condition 1' }), { target: { value: 'between' } });
      fireEvent.change(screen.getByRole('spinbutton', { name: 'Score condition 1 from' }), { target: { value: '60' } });
      fireEvent.change(screen.getByRole('spinbutton', { name: 'Score condition 1 to' }), { target: { value: '70' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Or' }));
      fireEvent.change(screen.getByRole('combobox', { name: 'Score condition 2' }), { target: { value: 'blank' } });
      fireEvent.click(popover().getByRole('button', { name: 'Apply' }));
      expect(names()).toEqual(['Alice', 'Dan', 'Eve']);
    });

    it('top N keeps the N largest values', () => {
      renderGrid();
      openFilter('Score');
      fireEvent.change(screen.getByRole('combobox', { name: 'Score condition 1' }), { target: { value: 'top' } });
      fireEvent.change(screen.getByRole('spinbutton', { name: 'Score condition 1 value' }), { target: { value: '2' } });
      fireEvent.click(popover().getByRole('button', { name: 'Apply' }));
      expect(names()).toEqual(['Bob', 'Cara']);
    });

    it('text conditions on a `condition` column (Enter applies)', () => {
      renderGrid();
      openFilter('Name');
      const op = screen.getByRole('combobox', { name: 'Name condition 1' });
      expect(within(op).getByRole('option', { name: 'Begins with' })).toBeInTheDocument();
      expect(within(op).queryByRole('option', { name: 'Top N' })).toBeNull();
      fireEvent.change(op, { target: { value: 'endsWith' } });
      const input = screen.getByRole('textbox', { name: 'Name condition 1 value' });
      fireEvent.change(input, { target: { value: 'E' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(names()).toEqual(['Alice', 'Eve']);
    });

    it('shows an applied filter when reopened', () => {
      renderGrid({
        filters: { score: { type: 'condition', value: { kind: 'number', conditions: [{ operator: 'lessThan', value: 75 }] } } },
      });
      expect(names()).toEqual(['Alice', 'Dan']);
      openFilter('Score');
      expect((screen.getByRole('combobox', { name: 'Score condition 1' }) as HTMLSelectElement).value).toBe('lessThan');
      expect((screen.getByRole('spinbutton', { name: 'Score condition 1 value' }) as HTMLInputElement).value).toBe('75');
    });
  });

  describe('quick filter', () => {
    const box = () => screen.getByRole('searchbox', { name: 'Search all columns' });
    const typeAndApply = (text: string) => {
      fireEvent.change(box(), { target: { value: text } });
      fireEvent.keyDown(box(), { key: 'Enter' });
    };

    it('the toolbar box filters rows across columns, every term required, and Escape clears', () => {
      const onQuickFilterChange = jest.fn();
      renderGrid({ quickFilterBox: true, onQuickFilterChange });
      typeAndApply('sales');
      expect(names()).toEqual(['Alice', 'Cara']);
      // Terms can match in different columns.
      typeAndApply('SALES  cara');
      expect(names()).toEqual(['Cara']);
      expect(onQuickFilterChange).toHaveBeenLastCalledWith('SALES  cara');
      fireEvent.keyDown(box(), { key: 'Escape' });
      expect(names()).toHaveLength(5);
      expect(onQuickFilterChange).toHaveBeenLastCalledWith('');
    });

    it('applies after a pause while typing', async () => {
      renderGrid({ quickFilterBox: true });
      fireEvent.change(box(), { target: { value: 'ops' } });
      expect(names()).toHaveLength(5);
      await waitFor(() => expect(names()).toEqual(['Eve']));
    });

    it('matches displayed text, skips hidden columns, and stacks on column filters', () => {
      const formatted: IColumnDef<SortFilterRow>[] = [
        columns[0] as IColumnDef<SortFilterRow>,
        { columnId: 'dept', name: 'Dept', valueFormatter: (v) => (v === 'Eng' ? 'Engineering' : String(v)) },
        columns[2] as IColumnDef<SortFilterRow>,
      ];
      const { rerender } = renderGrid({ columns: formatted, quickFilter: 'engineering' });
      expect(names()).toEqual(['Bob', 'Dan']);
      const props = { data: rows, columns: formatted, getRowId: (r: SortFilterRow) => r.id, defaultPageSize: 25, defaultSortBy: '' };
      rerender(<OGrid {...props} quickFilter="engineering" filters={{ score: { type: 'condition', value: { kind: 'number', conditions: [{ operator: 'lessThan', value: 75 }] } } }} />);
      expect(names()).toEqual(['Dan']);
      rerender(<OGrid {...props} quickFilter="engineering" visibleColumns={new Set(['name', 'score'])} />);
      expect(names()).toEqual([]);
    });

    it('matches column text filters against the current formatter', () => {
      const formatted = (currency: string): IColumnDef<SortFilterRow>[] => [
        columns[0]!, { columnId: 'score', name: 'Score', valueFormatter: v => `${currency} ${String(v)}` },
      ];
      const props = { data: rows, getRowId: (r: SortFilterRow) => r.id, defaultPageSize: 25, defaultSortBy: '' };
      const filters: IFilters = { score: { type: 'text', value: 'USD' } };
      const { rerender } = renderGrid({ columns: formatted('USD'), filters });
      expect(names()).toContain('Alice');
      const euros = formatted('EUR');
      rerender(<OGrid {...props} columns={euros} filters={filters} />);
      expect(names()).toEqual([]);
      rerender(<OGrid {...props} columns={euros} filters={{ score: { type: 'text', value: 'EUR' } }} />);
      expect(names()).toContain('Alice');
    });

    it('follows a formatter change: the old shown text stops matching', () => {
      const withFormatter = (prefix: string): IColumnDef<SortFilterRow>[] => [
        columns[0] as IColumnDef<SortFilterRow>,
        { columnId: 'dept', name: 'Dept', valueFormatter: (v) => `${prefix} ${String(v)}` },
        columns[2] as IColumnDef<SortFilterRow>,
      ];
      const props = { data: rows, getRowId: (r: SortFilterRow) => r.id, defaultPageSize: 25, defaultSortBy: '' };
      const { rerender } = renderGrid({ columns: withFormatter('USD'), quickFilter: 'usd' });
      expect(names()).toHaveLength(5);
      rerender(<OGrid {...props} columns={withFormatter('EUR')} quickFilter="usd" />);
      expect(names()).toEqual([]);
      rerender(<OGrid {...props} columns={withFormatter('EUR')} quickFilter="eur" />);
      expect(names()).toHaveLength(5);
    });

    it('a value set from outside drops a pending keystroke', () => {
      jest.useFakeTimers();
      try {
        const onQuickFilterChange = jest.fn();
        const props = { data: rows, columns, getRowId: (r: SortFilterRow) => r.id, defaultPageSize: 25, defaultSortBy: '', quickFilterBox: true, onQuickFilterChange };
        const { rerender } = renderGrid({ quickFilterBox: true, quickFilter: '', onQuickFilterChange });
        fireEvent.change(box(), { target: { value: 'draft' } });
        rerender(<OGrid {...props} quickFilter="bob" />);
        act(() => { jest.advanceTimersByTime(500); });
        expect(onQuickFilterChange).not.toHaveBeenCalled();
        expect((box() as HTMLInputElement).value).toBe('bob');
      } finally {
        jest.useRealTimers();
      }
    });

    it('the echo of its own value does not reset what the user is still typing', () => {
      jest.useFakeTimers();
      try {
        const props = { data: rows, columns, getRowId: (r: SortFilterRow) => r.id, defaultPageSize: 25, defaultSortBy: '', quickFilterBox: true };
        const onQuickFilterChange = jest.fn();
        const { rerender } = renderGrid({ quickFilterBox: true, quickFilter: '', onQuickFilterChange });
        fireEvent.change(box(), { target: { value: 'a' } });
        act(() => { jest.advanceTimersByTime(250); });
        expect(onQuickFilterChange).toHaveBeenLastCalledWith('a');
        fireEvent.change(box(), { target: { value: 'al' } });
        // The host echoes 'a' back after the user has typed on.
        rerender(<OGrid {...props} onQuickFilterChange={onQuickFilterChange} quickFilter="a" />);
        expect((box() as HTMLInputElement).value).toBe('al');
        act(() => { jest.advanceTimersByTime(250); });
        expect(onQuickFilterChange).toHaveBeenLastCalledWith('al');
      } finally {
        jest.useRealTimers();
      }
    });

    it('a controlled value shows in the box and the grid follows the host', () => {
      const onQuickFilterChange = jest.fn();
      renderGrid({ quickFilterBox: { placeholder: 'Find reports' }, quickFilter: 'bob', onQuickFilterChange });
      expect(names()).toEqual(['Bob']);
      expect((box() as HTMLInputElement).value).toBe('bob');
      expect(box().getAttribute('placeholder')).toBe('Find reports');
      typeAndApply('alice');
      expect(onQuickFilterChange).toHaveBeenLastCalledWith('alice');
      expect(names()).toEqual(['Bob']);
    });

    it('is passed to a data source as quickFilter (trimmed)', async () => {
      const fetchPage = jest.fn(async (_params: IFetchParams) => ({ items: rows.slice(0, 1), totalCount: 1 }));
      const dataSource: IDataSource<SortFilterRow> = { fetchPage };
      render(<OGrid columns={columns} getRowId={(r) => r.id} dataSource={dataSource} quickFilter="  alice " />);
      await waitFor(() => expect(fetchPage).toHaveBeenCalled());
      expect(fetchPage.mock.calls[fetchPage.mock.calls.length - 1]?.[0].quickFilter).toBe('alice');
    });
  });

  describe('multi-select modes and array values', () => {
    interface ReportRow {
      id: number;
      title: string;
      status: string;
      reviewers: string[];
      comment: string;
    }
    const reports: ReportRow[] = [
      { id: 1, title: 'Q1', status: 'open', reviewers: ['Ana', 'Ben'], comment: '' },
      { id: 2, title: 'Q2', status: 'signed', reviewers: ['Ben'], comment: 'waiting on legal' },
      { id: 3, title: 'Q3', status: 'open', reviewers: [], comment: '' },
      { id: 4, title: 'Q4', status: 'draft', reviewers: ['Cy', 'Ana'], comment: '' },
    ];
    const reportColumns: IColumnDef<ReportRow>[] = [
      { columnId: 'title', name: 'Title', renderCell: (r) => <span data-testid="rp-title">{r.title}</span> },
      { columnId: 'status', name: 'Status', filterable: { type: 'multiSelect' } },
      {
        columnId: 'reviewers', name: 'Reviewers', filterable: { type: 'multiSelect', multiValue: true },
        valueFormatter: (v) => (Array.isArray(v) ? v.join(', ') : ''),
      },
    ];
    type ReportProps = IOGridProps<ReportRow>;
    const ReportGrid = OGrid as unknown as React.ComponentType<ReportProps>;
    const renderReports = (overrides: Partial<ReportProps> = {}) =>
      render(<ReportGrid {...({ data: reports, columns: reportColumns, getRowId: (r: ReportRow) => r.id, defaultPageSize: 25, ...overrides } as ReportProps)} />);
    const titles = () => screen.queryAllByTestId('rp-title').map((el) => el.textContent);
    const apply = () => fireEvent.click(screen.getAllByRole('button', { name: 'Apply' })[0] as HTMLElement);

    it('None of excludes the chosen options ("not in")', () => {
      const onFiltersChange = jest.fn();
      renderReports({ onFiltersChange });
      fireEvent.click(screen.getByRole('button', { name: 'Filter Status' }));
      const match = screen.getByRole('combobox', { name: 'Status match' });
      expect(within(match).queryByRole('option', { name: 'All of' })).toBeNull();
      fireEvent.change(match, { target: { value: 'none' } });
      fireEvent.click(screen.getByRole('checkbox', { name: 'open' }));
      apply();
      expect(titles()).toEqual(['Q2', 'Q4']);
      expect(onFiltersChange).toHaveBeenLastCalledWith({ status: { type: 'multiSelect', value: ['open'], mode: 'none' } });
      // Reopening shows the applied mode.
      fireEvent.click(screen.getByRole('button', { name: 'Filter Status, active' }));
      expect((screen.getByRole('combobox', { name: 'Status match' }) as HTMLSelectElement).value).toBe('none');
    });

    it('array columns list each item as an option and support All of', () => {
      renderReports();
      fireEvent.click(screen.getByRole('button', { name: 'Filter Reviewers' }));
      for (const name of ['Ana', 'Ben', 'Cy']) expect(screen.getByRole('checkbox', { name })).toBeInTheDocument();
      fireEvent.change(screen.getByRole('combobox', { name: 'Reviewers match' }), { target: { value: 'all' } });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Ben' }));
      apply();
      expect(titles()).toEqual(['Q1']);
    });

    it('array columns: Any of and None of', () => {
      const { rerender } = renderReports({ filters: { reviewers: { type: 'multiSelect', value: ['Ana'] } } });
      expect(titles()).toEqual(['Q1', 'Q4']);
      rerender(<ReportGrid data={reports} columns={reportColumns} getRowId={(r) => r.id} defaultPageSize={25} filters={{ reviewers: { type: 'multiSelect', value: ['Ana'], mode: 'none' } }} />);
      expect(titles()).toEqual(['Q2', 'Q3']);
    });

    it('getQuickFilterText lets the quick filter match text outside the columns', () => {
      renderReports({ quickFilter: 'legal', getQuickFilterText: (r) => r.comment });
      expect(titles()).toEqual(['Q2']);
    });

    it('a new getQuickFilterText re-filters', () => {
      const base = { data: reports, columns: reportColumns, getRowId: (r: ReportRow) => r.id, defaultPageSize: 25, quickFilter: 'legal' };
      const { rerender } = render(<ReportGrid {...({ ...base, getQuickFilterText: (r: ReportRow) => r.comment } as ReportProps)} />);
      expect(titles()).toEqual(['Q2']);
      rerender(<ReportGrid {...({ ...base, getQuickFilterText: () => '' } as ReportProps)} />);
      expect(titles()).toEqual([]);
    });
  });
}
