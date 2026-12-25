/**
 * Shared tests for the screen reader announcements (one polite live region per
 * grid). Each UI package calls createAnnouncementTests(OGrid).
 */
import * as React from 'react';
import { render, fireEvent, act, screen, waitFor } from '@testing-library/react';
import type { IColumnDef, ICellValueChangedEvent, IOGridApi, IOGridProps } from '../types';

interface Row { id: number; name: string; salary: number | null }

const people: Row[] = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, name: `Person ${i + 1}`, salary: 68000 + i }));
const columns: IColumnDef<Row>[] = [
  { columnId: 'name', name: 'Name', sortable: true, editable: true },
  { columnId: 'salary', name: 'Salary', sortable: true, editable: true, valueFormatter: (v) => `$${Number(v).toLocaleString('en-US')}` },
];

type OGridComponent = React.ForwardRefExoticComponent<IOGridProps<Row> & React.RefAttributes<IOGridApi<Row>>>;

export function createAnnouncementTests(OGrid: unknown): void {
  const Grid = OGrid as OGridComponent;

  function setup(props: Partial<IOGridProps<Row>> = {}) {
    const api = React.createRef<IOGridApi<Row>>();
    function Host() {
      const [data, setData] = React.useState(people);
      const onCellValueChanged = (e: ICellValueChangedEvent<Row>) =>
        setData((rows) => rows.map((row) => (row.id === e.item.id ? { ...row, [e.columnId]: e.newValue } : row)));
      const gridProps = { data, columns, getRowId: (row: Row) => row.id, defaultPageSize: 10, editable: true, onCellValueChanged, ...props } as IOGridProps<Row>;
      return <Grid {...gridProps} ref={api} />;
    }
    const { container } = render(<Host />);
    const region = () => container.querySelector('[data-ogrid-announcer]');
    const cell = (row: number, col: number) =>
      container.querySelector(`tbody [data-row-index="${row}"][data-col-index="${col}"]`) as HTMLElement;
    return { api, container, region, cell, said: () => region()?.textContent?.trim() };
  }

  const nextPage = () => fireEvent.click(screen.getByRole('button', { name: /next page/i }));

  describe('screen reader announcements', () => {
    it('start with a silent, polite live region', () => {
      const { region, said } = setup();
      expect(region()?.getAttribute('aria-live')).toBe('polite');
      expect(said()).toBe('');
    });

    it('name the sorted column and its direction', async () => {
      const { api, said } = setup();
      act(() => { api.current?.applyColumnState({ sort: { field: 'salary', direction: 'desc' } }); });
      await waitFor(() => expect(said()).toBe('Sorted by Salary, descending'));
      act(() => { api.current?.applyColumnState({ sort: { field: 'name', direction: 'asc' } }); });
      await waitFor(() => expect(said()).toBe('Sorted by Name, ascending'));
      const sorted = api.current?.getColumnState();
      act(() => { api.current?.applyColumnState({ sort: { field: '', direction: 'asc' } }); });
      await waitFor(() => expect(said()).toBe('Sorting removed'));
      // The state says so without a sort on nothing, and applying it removes a later sort.
      const unsorted = api.current?.getColumnState();
      expect([sorted?.sort, sorted?.sortModel, unsorted?.sort, unsorted?.sortModel]).toEqual([{ field: 'name', direction: 'asc' }, undefined, undefined, []]);
      act(() => { if (sorted) api.current?.applyColumnState(sorted); });
      await waitFor(() => expect(said()).toBe('Sorted by Name, ascending'));
      act(() => { if (unsorted) api.current?.applyColumnState(unsorted); });
      await waitFor(() => expect(said()).toBe('Sorting removed'));
    });

    it('count the rows that filters leave', async () => {
      const { api, said } = setup({ quickFilterBox: true });
      act(() => { api.current?.setFilterModel({ name: { type: 'text', value: 'Person 2' } }); });
      await waitFor(() => expect(said()).toBe('7 rows match the filters'));
      act(() => { api.current?.setFilterModel({ name: { type: 'text', value: 'nobody' } }); });
      await waitFor(() => expect(said()).toBe('No rows match the filters'));
      act(() => { api.current?.setFilterModel({}); });
      await waitFor(() => expect(said()).toBe('Filters removed, 25 rows'));
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Person 25' } });
      await waitFor(() => expect(said()).toBe('1 row matches the filters'));
    });

    it('say which rows a page shows', async () => {
      const { said } = setup();
      nextPage();
      await waitFor(() => expect(said()).toBe('Showing 11 to 20 of 25 rows, page 2 of 3'));
      nextPage();
      await waitFor(() => expect(said()).toBe('Showing 21 to 25 of 25 rows, page 3 of 3'));
    });

    it('count the selected rows', async () => {
      const { api, said } = setup({ rowSelection: 'multiple' });
      act(() => { api.current?.setSelectedRows([1]); });
      await waitFor(() => expect(said()).toBe('1 row selected'));
      act(() => { api.current?.setSelectedRows([1, 2, 3]); });
      await waitFor(() => expect(said()).toBe('3 rows selected'));
      act(() => { api.current?.setSelectedRows([]); });
      await waitFor(() => expect(said()).toBe('No rows selected'));
    });

    it('name the cell being edited, then its old and new value as displayed', async () => {
      const { cell, container, said } = setup();
      nextPage();
      await waitFor(() => expect(cell(2, 1).textContent).toContain('$68,012'));
      fireEvent.doubleClick(cell(2, 1));
      await waitFor(() => expect(said()).toBe('Editing Salary, row 13'));
      const input = container.querySelector('tbody input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '72000' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(said()).toBe('Salary changed from $68,012 to $72,000'));
    });

    it('give one message for a change to several cells', async () => {
      const { api, said } = setup();
      act(() => {
        api.current?.setCellValue(1, 'name', 'Ada');
        api.current?.setCellValue(2, 'name', 'Bob');
      });
      await waitFor(() => expect(said()).toBe('2 cells changed'));
    });

    it('can be translated, skipped one by one or turned off', async () => {
      const custom = setup({ rowSelection: 'multiple', announcements: { rowsSelected: (n) => `${n} Zeilen`, pageChanged: () => '' } });
      act(() => { custom.api.current?.setSelectedRows([1, 2]); });
      await waitFor(() => expect(custom.said()).toBe('2 Zeilen'));
      nextPage();
      await waitFor(() => expect(custom.container.textContent).toContain('Person 11'));
      expect(custom.said()).toBe('2 Zeilen');
      expect(setup({ announcements: false }).region()).toBeNull();
    });
  });
}
