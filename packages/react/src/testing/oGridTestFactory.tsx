/**
 * Shared OGrid (top-level component) tests.
 * Each UI package calls createOGridTests(OGrid) to run these.
 */
import * as React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { fixtureRows, fixtureColumns, getRowId } from './fixtures';
import type { IOGridProps } from '../types';
import type { FixtureRow } from './fixtures';

export function createOGridTests(OGrid: React.ComponentType<IOGridProps<FixtureRow>>): void {
  function renderOGrid(overrides: Partial<IOGridProps<FixtureRow>> = {}) {
    const defaultProps = {
      data: fixtureRows,
      columns: fixtureColumns,
      getRowId,
      entityLabelPlural: 'items',
      defaultPageSize: 10,
    };
    // Merge before the JSX spread: IOGridProps is a client/server
    // discriminated union and spreading two partials defeats the narrowing.
    const props = { ...defaultProps, ...overrides } as IOGridProps<FixtureRow>;
    return render(<OGrid {...props} />);
  }

  it('renders rows from items', () => {
    renderOGrid();
    expect(screen.getAllByTestId('cell-name').map((el) => el.textContent)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(screen.getAllByTestId('cell-status').map((el) => el.textContent)).toEqual(['Active', 'Closed', 'Active']);
  });

  it('uses defaultSortBy and defaultSortDirection', () => {
    renderOGrid({ defaultSortBy: 'name', defaultSortDirection: 'desc' });
    expect(screen.getAllByTestId('cell-name').map((el) => el.textContent)).toEqual(['Gamma', 'Beta', 'Alpha']);
  });

  it('filtering reduces visible rows', () => {
    renderOGrid({ defaultPageSize: 10 });
    const filterButton = screen.getByRole('button', { name: /filter status/i });
    fireEvent.click(filterButton);
    // Select only "Closed": use Select all, then deselect "Active" via checkbox
    fireEvent.click(screen.getByRole('button', { name: /select all/i }));
    // Deselect "Active" by clicking its checkbox
    const checkboxes = screen.getAllByRole('checkbox');
    // First non-"select all" checkbox is "Active"
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(screen.getAllByTestId('cell-name').map((el) => el.textContent)).toEqual(['Beta']);
  });

  it('pagination shows correct slice', () => {
    renderOGrid({ defaultPageSize: 2 });
    expect(screen.getAllByTestId('cell-name')).toHaveLength(2);
    expect(screen.getByText(/Showing 1 to 2 of 3 items/i)).toBeInTheDocument();
    const nextButton = screen.getByRole('button', { name: /next page/i });
    fireEvent.click(nextButton);
    expect(screen.getAllByTestId('cell-name')).toHaveLength(1);
    expect(screen.getByText(/Showing 3 to 3 of 3 items/i)).toBeInTheDocument();
  });

  it("selecting All in the page-size dropdown shows every row", () => {
    renderOGrid({ defaultPageSize: 2, pageSizeOptions: [2, 'all'] });
    expect(screen.getAllByTestId('cell-name')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: 'all' } });
    expect(screen.getAllByTestId('cell-name')).toHaveLength(3);
    expect(screen.getByText(/Showing 1 to 3 of 3 items/i)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'All' })).toBeInTheDocument();
  });

  it("defaultPageSize 'all' renders every row from the first paint", () => {
    renderOGrid({ defaultPageSize: 'all', pageSizeOptions: [10, 'all'] });
    expect(screen.getAllByTestId('cell-name')).toHaveLength(3);
    expect(screen.getByText(/Showing 1 to 3 of 3 items/i)).toBeInTheDocument();
  });

  it("pageSize 'all' tracks a shrinking filtered dataset", () => {
    renderOGrid({ defaultPageSize: 'all', pageSizeOptions: [10, 'all'] });
    fireEvent.click(screen.getByRole('button', { name: /filter status/i }));
    fireEvent.click(screen.getByRole('button', { name: /select all/i }));
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]!); // deselect "Active", leaving only "Closed"
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(screen.getAllByTestId('cell-name').map((el) => el.textContent)).toEqual(['Beta']);
    expect(screen.getByText(/Showing 1 to 1 of 1 items/i)).toBeInTheDocument();
  });

  it('column visibility toggles columns', () => {
    renderOGrid();
    expect(screen.getAllByTestId('cell-status')).toHaveLength(3);
    const columnVisibilityButton = screen.getByRole('button', { name: /column visibility/i });
    fireEvent.click(columnVisibilityButton);
    const statusCheckbox = screen.getByRole('checkbox', { name: 'Status' });
    fireEvent.click(statusCheckbox);
    expect(screen.queryAllByTestId('cell-status')).toHaveLength(0);
    expect(screen.getAllByTestId('cell-name')).toHaveLength(3);
  });

  it('hides column chooser when columnChooser={false}', () => {
    renderOGrid({ columnChooser: false });
    expect(screen.queryByRole('button', { name: /column visibility/i })).not.toBeInTheDocument();
  });

  it('hides column chooser from toolbar when columnChooser="sidebar"', () => {
    renderOGrid({ columnChooser: 'sidebar' });
    expect(screen.queryByRole('button', { name: /column visibility/i })).not.toBeInTheDocument();
  });

  it('shows column chooser by default (columnChooser unset)', () => {
    renderOGrid();
    expect(screen.getByRole('button', { name: /column visibility/i })).toBeInTheDocument();
  });

  it('integration: filter reduces rows, sort changes order, page size changes row count, column hide hides column', () => {
    renderOGrid({ defaultPageSize: 2 });
    expect(screen.getAllByTestId('cell-name')).toHaveLength(2);
    expect(screen.getAllByTestId('cell-status')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /filter status/i }));
    // Select only "Active": use Select all, then deselect "Closed" via checkbox
    fireEvent.click(screen.getByRole('button', { name: /select all/i }));
    const filterCheckboxes = screen.getAllByRole('checkbox');
    // Second checkbox is "Closed"
    fireEvent.click(filterCheckboxes[1]!);
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(screen.getAllByTestId('cell-name').map((el) => el.textContent)).toEqual(['Alpha', 'Gamma']);
    const rowsSelect = screen.getByLabelText('Rows per page');
    fireEvent.change(rowsSelect, { target: { value: '50' } });
    expect(screen.getAllByTestId('cell-name')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /column visibility/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Status' }));
    expect(screen.queryByTestId('cell-status')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('cell-name')).toHaveLength(2);
  });

  it('fullScreen=true renders a fullscreen toggle button', () => {
    renderOGrid({ fullScreen: true });
    expect(screen.getByRole('button', { name: /fullscreen/i })).toBeInTheDocument();
  });

  it('fullScreen=false (default) does not render fullscreen button', () => {
    renderOGrid();
    expect(screen.queryByRole('button', { name: /fullscreen/i })).not.toBeInTheDocument();
  });

  it('clicking fullscreen button toggles to fullscreen mode', () => {
    const { container } = renderOGrid({ fullScreen: true });
    const btn = screen.getByRole('button', { name: /fullscreen/i });
    fireEvent.click(btn);
    // After entering fullscreen, button label changes to "Exit fullscreen"
    expect(screen.getByRole('button', { name: /exit fullscreen/i })).toBeInTheDocument();
    // Container style should change to fixed positioning
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.position).toBe('fixed');
  });

  it('clicking fullscreen button again exits fullscreen', () => {
    const { container } = renderOGrid({ fullScreen: true });
    const btn = screen.getByRole('button', { name: /fullscreen/i });
    // Enter fullscreen
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: /exit fullscreen/i })).toBeInTheDocument();
    // Exit fullscreen
    fireEvent.click(screen.getByRole('button', { name: /exit fullscreen/i }));
    expect(screen.getByRole('button', { name: /fullscreen/i })).toBeInTheDocument();
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.position).not.toBe('fixed');
  });

  it('Escape key exits fullscreen mode', () => {
    renderOGrid({ fullScreen: true });
    const btn = screen.getByRole('button', { name: /fullscreen/i });
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: /exit fullscreen/i })).toBeInTheDocument();
    // Press Escape to exit fullscreen
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /fullscreen/i })).toBeInTheDocument();
  });

  it('onFullScreenChange reports fullscreen and isFullScreen controls it', () => {
    const onFullScreenChange = jest.fn();
    const first = renderOGrid({ fullScreen: true, onFullScreenChange });
    fireEvent.click(screen.getByRole('button', { name: /fullscreen/i }));
    expect(onFullScreenChange).toHaveBeenLastCalledWith(true);
    expect((first.container.firstElementChild as HTMLElement).style.zIndex).toBe('var(--ogrid-z-fullscreen, 9999)');
    expect(document.body.style.overflow).toBe('hidden');
    first.unmount();
    expect(document.body.style.overflow).toBe('');

    const { container } = renderOGrid({ isFullScreen: true });
    expect((container.firstElementChild as HTMLElement).style.position).toBe('fixed');
    expect(screen.queryByRole('button', { name: /fullscreen/i })).not.toBeInTheDocument();
  });

  describe('header corner menu', () => {
    const openCorner = () => fireEvent.click(screen.getByRole('button', { name: 'Grid options' }));

    it('replaces the toolbar row: no chooser or fullscreen button unless asked for', () => {
      const { container } = renderOGrid({ headerMenu: true });
      expect(screen.getByRole('button', { name: 'Grid options' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /column visibility/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /fullscreen/i })).not.toBeInTheDocument();
      // root > bordered container: its first child is the grid area, not a toolbar strip.
      const bordered = (container.firstElementChild as HTMLElement).firstElementChild as HTMLElement;
      expect(bordered.firstElementChild?.querySelector('[data-ogrid-scroll-container]')).not.toBeNull();
    });

    it('keeps a toolbar that has a search box in it, without the chooser', () => {
      renderOGrid({ headerMenu: true, quickFilterBox: true });
      expect(screen.getByRole('searchbox', { name: 'Search all columns' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /column visibility/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Grid options' })).toBeInTheDocument();
    });

    it('keeps the toolbar chooser when columnChooser is set explicitly', () => {
      renderOGrid({ headerMenu: true, columnChooser: 'toolbar' });
      expect(screen.getByRole('button', { name: /column visibility/i })).toBeInTheDocument();
    });

    it('Columns toggles a column from the checklist and keeps the menu open', () => {
      renderOGrid({ headerMenu: true });
      openCorner();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Columns' }));
      const status = screen.getByRole('menuitemcheckbox', { name: /Status/ });
      expect(status).toHaveAttribute('aria-checked', 'true');
      // Required columns can't be hidden.
      expect(screen.getByRole('menuitemcheckbox', { name: /Name/ })).toBeDisabled();
      fireEvent.click(status);
      expect(screen.queryByTestId('cell-status')).not.toBeInTheDocument();
      expect(screen.getByRole('menuitemcheckbox', { name: /Status/ })).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(screen.getByRole('menuitem', { name: 'Show all columns' }));
      expect(screen.getAllByTestId('cell-status').length).toBeGreaterThan(0);
    });

    it('Full screen enters and exits fullscreen and reports it', () => {
      const onFullScreenChange = jest.fn();
      const { container } = renderOGrid({ headerMenu: true, onFullScreenChange });
      openCorner();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Full screen' }));
      expect(onFullScreenChange).toHaveBeenLastCalledWith(true);
      expect((container.firstElementChild as HTMLElement).style.position).toBe('fixed');
      openCorner();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Exit full screen' }));
      expect(onFullScreenChange).toHaveBeenLastCalledWith(false);
      expect((container.firstElementChild as HTMLElement).style.position).not.toBe('fixed');
    });

    it('a controlled grid asks again when the parent declines', () => {
      const onFullScreenChange = jest.fn();
      renderOGrid({ headerMenu: true, isFullScreen: false, onFullScreenChange });
      for (let i = 0; i < 2; i++) {
        fireEvent.click(screen.getByRole('button', { name: 'Grid options' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Full screen' }));
      }
      expect(onFullScreenChange.mock.calls).toEqual([[true], [true]]);
    });

    it('Reset columns restores default visibility, order and widths', () => {
      const onColumnOrderChange = jest.fn();
      const onColumnsReset = jest.fn();
      renderOGrid({ headerMenu: true, columnReorder: true, onColumnOrderChange, onColumnsReset });
      const resize = () => screen.getByRole('separator', { name: 'Resize column Status' });
      const startWidth = resize().getAttribute('aria-valuenow');
      fireEvent.keyDown(resize(), { key: 'ArrowRight' });
      fireEvent.keyDown(resize(), { key: 'ArrowRight' });
      expect(resize().getAttribute('aria-valuenow')).not.toBe(startWidth);
      fireEvent.click(screen.getByRole('button', { name: 'Grid options' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Columns' }));
      fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Status/ }));
      expect(screen.queryByTestId('cell-status')).not.toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole('menuitemcheckbox', { name: /Status/ }), { key: 'Escape' });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Reset columns' }));
      expect(screen.getAllByTestId('cell-status').length).toBeGreaterThan(0);
      expect(resize().getAttribute('aria-valuenow')).toBe(startWidth);
      expect(onColumnOrderChange).toHaveBeenLastCalledWith(fixtureColumns.map((c) => c.columnId));
      expect(onColumnsReset).toHaveBeenCalledTimes(1);
    });

    it('adds app items and submenus, and a function can hide built-ins', () => {
      const csv = jest.fn();
      const { unmount } = renderOGrid({
        headerMenu: true,
        headerMenuItems: [{ id: 'export', label: 'Export', items: [{ id: 'csv', label: 'CSV', onClick: csv }] }],
      });
      openCorner();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'CSV' }));
      expect(csv).toHaveBeenCalled();
      unmount();

      renderOGrid({
        headerMenu: true,
        headerMenuItems: (items) => [{ id: 'mine', label: 'Mine' }, ...items.filter((i) => i.id !== 'autosizeAll')],
      });
      openCorner();
      const labels = screen.getAllByRole('menuitem').map((el) => el.textContent);
      expect(labels[0]).toBe('Mine');
      expect(labels).not.toContain('Autosize all columns');
    });
  });

  describe('column menu items', () => {
    it('right-clicking a header opens its menu with Choose columns and Full screen', () => {
      renderOGrid({ fullScreen: true });
      fireEvent.contextMenu(screen.getByRole('columnheader', { name: /Status/ }));
      const menu = screen.getByRole('menu', { name: 'Status column options' });
      expect(menu).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Choose columns' })).toHaveAttribute('aria-haspopup', 'menu');
      fireEvent.click(screen.getByRole('menuitem', { name: 'Full screen' }));
      expect(screen.getByRole('button', { name: /exit fullscreen/i })).toBeInTheDocument();
    });

    it('leaves Full screen out when fullscreen is not enabled', () => {
      renderOGrid();
      fireEvent.contextMenu(screen.getByRole('columnheader', { name: /Status/ }));
      expect(screen.getByRole('menuitem', { name: 'Choose columns' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /full screen/i })).not.toBeInTheDocument();
    });

    it('columnMenuItems gets the column id and can drop built-ins', () => {
      const onPick = jest.fn();
      renderOGrid({
        columnMenuItems: (items, { columnId }) => [
          ...items.filter((i) => !i.id.startsWith('pin') && i.id !== 'unpin'),
          { id: 'pick', label: `Pick ${columnId}`, onClick: () => onPick(columnId) },
        ],
      });
      fireEvent.click(screen.getByRole('button', { name: 'Status column options' }));
      expect(screen.queryByRole('menuitem', { name: 'Pin left' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Pick status' }));
      expect(onPick).toHaveBeenCalledWith('status');
    });
  });

  describe('fullScreenShortcut', () => {
    const pressOnCell = (key: string, init: KeyboardEventInit = {}) => {
      const cell = screen.getAllByTestId('cell-status')[0]?.closest('td')?.querySelector('[data-row-index]') as HTMLElement;
      fireEvent.pointerDown(cell);
      fireEvent.keyDown(cell, { key, ...init });
    };

    it('f toggles fullscreen on a read-only grid', () => {
      const { container } = renderOGrid({ headerMenu: true, editable: false });
      pressOnCell('f');
      expect((container.firstElementChild as HTMLElement).style.position).toBe('fixed');
      pressOnCell('f');
      expect((container.firstElementChild as HTMLElement).style.position).not.toBe('fixed');
    });

    it('a plain key gives way on an editable cell; a modified one does not', () => {
      const onCellValueChanged = jest.fn();
      const columns = fixtureColumns.map((c) => (c.columnId === 'status' ? { ...c, editable: true } : c));
      const { container, unmount } = renderOGrid({ headerMenu: true, editable: true, onCellValueChanged, columns });
      pressOnCell('f');
      expect((container.firstElementChild as HTMLElement).style.position).not.toBe('fixed');
      unmount();
      const second = renderOGrid({ headerMenu: true, editable: true, onCellValueChanged, columns, fullScreenShortcut: 'Shift+F' });
      pressOnCell('F', { shiftKey: true });
      expect((second.container.firstElementChild as HTMLElement).style.position).toBe('fixed');
    });

    it('is off without a way into fullscreen, or with false', () => {
      const { container, unmount } = renderOGrid({ editable: false });
      pressOnCell('f');
      expect((container.firstElementChild as HTMLElement).style.position).not.toBe('fixed');
      unmount();
      const second = renderOGrid({ headerMenu: true, editable: false, fullScreenShortcut: false });
      pressOnCell('f');
      expect((second.container.firstElementChild as HTMLElement).style.position).not.toBe('fixed');
    });
  });

  it('cellReferences=true renders column letters, row numbers, and name box', () => {
    const { container } = renderOGrid({ cellReferences: true });
    // Column letters should be present
    const allTh = container.querySelectorAll('thead th');
    const letterCells = Array.from(allTh).filter(th => {
      const text = th.textContent?.trim();
      return text === 'A' || text === 'B';
    });
    expect(letterCells.length).toBeGreaterThanOrEqual(2);
    // Name box should render with aria-label
    const nameBox = container.querySelector('[aria-label="Active cell reference"]');
    expect(nameBox).toBeInTheDocument();
    // Name box is an empty input showing an em dash placeholder when no cell is active
    expect((nameBox as HTMLInputElement).value).toBe('');
    expect(nameBox?.getAttribute('placeholder')).toBe('\u2014');
  });

  it('cellReferences=false (default) does not render column letters or name box', () => {
    const { container } = renderOGrid();
    const nameBox = container.querySelector('[aria-label="Active cell reference"]');
    expect(nameBox).not.toBeInTheDocument();
  });

  it('showRowNumbers=true without cellReferences does not render column letters or name box', () => {
    const { container } = renderOGrid({ showRowNumbers: true });
    const nameBox = container.querySelector('[aria-label="Active cell reference"]');
    expect(nameBox).not.toBeInTheDocument();
    // Row numbers header "#" should be present in thead
    const allTh = container.querySelectorAll('thead th');
    const hashHeader = Array.from(allTh).find(th => th.textContent?.trim() === '#');
    expect(hashHeader).toBeTruthy();
  });

  describe('sorted order through edits, inserts and deletes (Excel-like snapshot)', () => {
    // Fixture rows sorted by name desc: Gamma, Beta, Alpha.
    const nameDesc = { field: 'name', direction: 'desc' as const };
    const nameAsc = { field: 'name', direction: 'asc' as const };
    const delta: FixtureRow = { id: '4', name: 'Delta', status: 'Closed' };
    const echo: FixtureRow = { id: '5', name: 'Echo', status: 'Active' };
    const names = () => screen.getAllByTestId('cell-name').map((el) => el.textContent);

    /** Host-controlled data + sort; `update` re-renders like a host applying an edit, insert or delete. */
    function renderSorted(extra: Partial<IOGridProps<FixtureRow>> = {}) {
      const build = (data: FixtureRow[], more: Partial<IOGridProps<FixtureRow>>) =>
        ({
          data, columns: fixtureColumns, getRowId, entityLabelPlural: 'items', defaultPageSize: 10,
          sort: nameDesc, ...extra, ...more,
        }) as IOGridProps<FixtureRow>;
      const view = render(<OGrid {...build(fixtureRows, {})} />);
      return {
        update: (data: FixtureRow[], more: Partial<IOGridProps<FixtureRow>> = {}) =>
          view.rerender(<OGrid {...build(data, more)} />),
      };
    }

    it('an edited row keeps its place until the user sorts again', () => {
      const { update } = renderSorted();
      expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
      // Rename Alpha so it would sort first under name desc.
      update(fixtureRows.map((r) => (r.id === '1' ? { ...r, name: 'Zulu' } : r)));
      expect(names()).toEqual(['Gamma', 'Beta', 'Zulu']);
    });

    it('an inserted row is appended last, on the last page, under the same sort', () => {
      const { update } = renderSorted({ defaultPageSize: 3 });
      expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
      update([...fixtureRows, delta]);
      expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
      expect(screen.getByText(/Showing 1 to 3 of 4 items/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /next page/i }));
      expect(names()).toEqual(['Delta']);
    });

    it('a deleted row drops out and the others keep their order', () => {
      const { update } = renderSorted();
      update(fixtureRows.filter((r) => r.id !== '2'));
      expect(names()).toEqual(['Gamma', 'Alpha']);
    });

    it('changing the sort re-sorts everything, including the inserted row', () => {
      const { update } = renderSorted();
      const inserted = [...fixtureRows, delta];
      update(inserted);
      expect(names()).toEqual(['Gamma', 'Beta', 'Alpha', 'Delta']);
      update(inserted, { sort: nameAsc });
      expect(names()).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    });

    it('with an active filter, a non-matching insert stays hidden and a matching one is appended', () => {
      const filters = { status: { type: 'multiSelect' as const, value: ['Active'] } };
      const { update } = renderSorted({ filters });
      expect(names()).toEqual(['Gamma', 'Alpha']);
      update([...fixtureRows, delta], { filters });
      expect(names()).toEqual(['Gamma', 'Alpha']);
      update([...fixtureRows, delta, echo], { filters });
      expect(names()).toEqual(['Gamma', 'Alpha', 'Echo']);
    });

    it('worker sort keeps the same order through an insert and a delete', async () => {
      const { update } = renderSorted({ workerSort: true });
      await waitFor(() => expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']));
      update([...fixtureRows, delta], { workerSort: true });
      await waitFor(() => expect(names()).toEqual(['Gamma', 'Beta', 'Alpha', 'Delta']));
      update([...fixtureRows, delta].filter((r) => r.id !== '2'), { workerSort: true });
      await waitFor(() => expect(names()).toEqual(['Gamma', 'Alpha', 'Delta']));
    });
  });

  describe('inline dataSource objects', () => {
    const page = () => Promise.resolve({ items: fixtureRows, totalCount: fixtureRows.length });

    function Host({ tick, sourceKey, fetchPage }: { tick: number; sourceKey?: string; fetchPage: (key?: string) => Promise<{ items: FixtureRow[]; totalCount: number }> }) {
      return (
        <div data-tick={tick}>
          <OGrid
            columns={fixtureColumns}
            getRowId={getRowId}
            // A new object and a new function on every render.
            dataSource={{ fetchPage: () => fetchPage(sourceKey) }}
            dataSourceKey={sourceKey}
          />
        </div>
      );
    }

    it('a parent re-render does not refetch when dataSourceKey is unchanged; a new key refetches', async () => {
      const fetchPage = jest.fn(page);
      const { rerender } = render(<Host tick={0} sourceKey="a" fetchPage={fetchPage} />);
      await waitFor(() => expect(screen.getByText('Alpha')).toBeInTheDocument());
      for (let tick = 1; tick <= 3; tick++) {
        rerender(<Host tick={tick} sourceKey="a" fetchPage={fetchPage} />);
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(fetchPage).toHaveBeenCalledTimes(1);
      rerender(<Host tick={4} sourceKey="b" fetchPage={fetchPage} />);
      await waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(2));
      expect(fetchPage).toHaveBeenLastCalledWith('b');
    });
  });

  describe('windowed dataSource', () => {
    it('says that it is loading, and when nothing matches', async () => {
      let answer: (count: number) => void = () => {};
      const dataSource = { getRowCount: () => new Promise<number>((resolve) => { answer = resolve; }), getRows: async () => ({ items: [] }) };
      const onFiltersChange = jest.fn();
      const { container } = renderOGrid({ data: undefined, dataSource, filters: { name: { type: 'text', value: 'zzz' } }, onFiltersChange } as Partial<IOGridProps<FixtureRow>>);
      expect(container.querySelector('[data-empty]')).toBeNull();
      expect(screen.getByText('Loading…')).toBeInTheDocument();
      await act(async () => answer(0));
      expect(screen.queryByText('Loading…')).toBeNull();
      expect(screen.getByText(/No results found/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'clear all filters' }));
      expect(onFiltersChange).toHaveBeenCalledWith({});
    });
  });

  it('statusBar shows the number of rows', () => {
    renderOGrid({ statusBar: true });
    expect(screen.getByRole('status').textContent).toBe('Rows:3');
  });

  describe('row selection events', () => {
    it('rows that the app deletes are no longer selected', () => {
      const onSelectionChange = jest.fn();
      const props = { data: fixtureRows, columns: fixtureColumns, getRowId, rowSelection: 'multiple', onSelectionChange } as IOGridProps<FixtureRow>;
      const { rerender } = render(<OGrid {...props} />);
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 1' }));
      rerender(<OGrid {...{ ...props, data: fixtureRows.slice(1) } as IOGridProps<FixtureRow>} />);
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 2' }));
      const last = onSelectionChange.mock.calls[1]?.[0];
      expect(last.selectedItems).toHaveLength(1);
      expect(last.selectedRowIds).toEqual(last.selectedItems.map(getRowId));
      expect(last.selectedItems[0]).not.toBe(fixtureRows[0]);
    });

    const lastEvent = (fn: jest.Mock) => fn.mock.calls[fn.mock.calls.length - 1]?.[0] as { selectedRowIds: string[]; selectedItems: FixtureRow[] };

    it('selectedItems lists every selected row, including rows on other pages', () => {
      const onSelectionChange = jest.fn();
      renderOGrid({ defaultPageSize: 2, rowSelection: 'multiple', onSelectionChange });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 1' })); // Alpha
      fireEvent.click(screen.getByRole('button', { name: /next page/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 1' })); // Gamma
      const event = lastEvent(onSelectionChange);
      expect([...event.selectedRowIds].sort()).toEqual(['1', '3']);
      expect(event.selectedItems.map((r) => r.name).sort()).toEqual(['Alpha', 'Gamma']);
    });

    it('selectedItems from the header checkbox keep the other pages\' rows', () => {
      const onSelectionChange = jest.fn();
      renderOGrid({ defaultPageSize: 2, rowSelection: 'multiple', onSelectionChange });
      fireEvent.click(screen.getByRole('button', { name: /next page/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 1' })); // Gamma
      fireEvent.click(screen.getByRole('button', { name: /previous page/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /select all/i }));
      const event = lastEvent(onSelectionChange);
      expect(event.selectedItems.map((r) => r.name).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(event.selectedItems).toHaveLength(event.selectedRowIds.length);
    });
  });

  describe('shift-click row range', () => {
    const selectedNames = (fn: jest.Mock) => {
      const event = fn.mock.calls[fn.mock.calls.length - 1]?.[0] as { selectedItems: FixtureRow[] };
      return event.selectedItems.map((r) => r.name).sort();
    };
    const box = (n: number) => screen.getByRole('checkbox', { name: `Select row ${n}` });
    const mouseClick = (el: HTMLElement, shiftKey = false) => {
      fireEvent.mouseDown(el, { shiftKey });
      fireEvent.click(el, { shiftKey });
    };

    it('selects the range in the displayed (sorted) order from the last clicked row', () => {
      const onSelectionChange = jest.fn();
      renderOGrid({ rowSelection: 'multiple', onSelectionChange, defaultSortBy: 'name', defaultSortDirection: 'desc' });
      mouseClick(box(1)); // Gamma
      mouseClick(box(2), true); // Beta
      expect(selectedNames(onSelectionChange)).toEqual(['Beta', 'Gamma']);
    });

    it('a later keyboard toggle is not treated as a shift-click', () => {
      const onSelectionChange = jest.fn();
      renderOGrid({ rowSelection: 'multiple', onSelectionChange });
      mouseClick(box(1)); // Alpha
      mouseClick(box(2), true); // Beta: Alpha..Beta
      expect(selectedNames(onSelectionChange)).toEqual(['Alpha', 'Beta']);
      // Space on the focused checkbox: a click with no mouse press before it.
      fireEvent.keyDown(box(1), { key: ' ' });
      fireEvent.click(box(1));
      expect(selectedNames(onSelectionChange)).toEqual(['Beta']);
    });
  });
}
