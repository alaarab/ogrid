/**
 * Shared tests for the names assistive technology reads for the grid, its
 * headers, editors and filters. Each UI package calls
 * createAccessibleNameTests(OGrid, axe), with axe from jest-axe.
 */
import * as React from 'react';
import { render, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { IColumnDef, IOGridProps } from '../types';

interface Row { id: number; name: string; status: string; due: string; owner: string }

const rows: Row[] = [
  { id: 1, name: 'Apollo', status: 'Open', due: '2024-01-10', owner: 'ann@example.com' },
  { id: 2, name: 'Borealis', status: 'Closed', due: '2024-02-10', owner: 'bob@example.com' },
];
const columns: IColumnDef<Row>[] = [
  { columnId: 'name', name: 'Project', sortable: true, editable: true, filterable: { type: 'text' } },
  { columnId: 'status', name: 'Status', filterable: { type: 'multiSelect' } },
  { columnId: 'due', name: 'Due', type: 'date', editable: true },
  { columnId: 'owner', name: 'Owner', filterable: { type: 'people' } },
];

export function createAccessibleNameTests(OGrid: unknown, axe: (html: Element) => Promise<{ violations: unknown[] }>): void {
  const Grid = OGrid as React.ComponentType<IOGridProps<Row>>;
  const show = (props: Partial<IOGridProps<Row>> = {}) =>
    render(<Grid {...({ data: rows, columns, getRowId: (row: Row) => row.id, editable: true, onCellValueChanged: () => {}, 'aria-label': 'Projects', ...props } as IOGridProps<Row>)} />);

  const openFilter = async (column: string) => {
    fireEvent.click(screen.getByRole('button', { name: `Filter ${column}` }));
    return within(await waitFor(() => {
      const surface = document.querySelector<HTMLElement>(`[role][aria-label="Filter ${column}"]`);
      if (!surface) throw new Error('The filter is not open');
      return surface;
    }));
  };

  it('names the grid and gives each header its column name alone', () => {
    show();
    expect(screen.getByRole('grid', { name: 'Projects' })).toBeInTheDocument();
    for (const { name } of columns) expect(screen.getByRole('columnheader', { name })).toBeInTheDocument();
  });

  it('names rows by the number they show, and the row number column', () => {
    show({ rowSelection: 'multiple', showRowNumbers: true, defaultPageSize: 1, pageSizeOptions: [1], page: 2, onPageChange: () => {} });
    expect(screen.getByRole('checkbox', { name: 'Select row 2' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Row number' })).toBeInTheDocument();
  });

  it.each([['name', 'Project'], ['due', 'Due']])('names the %s editor after its column', async (columnId, name) => {
    const { container } = show();
    const column = columns.findIndex((col) => col.columnId === columnId);
    fireEvent.doubleClick(container.querySelector(`tbody [data-row-index="0"][data-col-index="${column}"]`) as HTMLElement);
    expect(await screen.findByLabelText(name, { selector: 'td input, td textarea' })).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it.each([['Project', 'Filter Project'], ['Status', 'Search Status options'], ['Owner', 'Search Owner']])(
    'names the open %s filter and its text box', async (column, name) => {
      show();
      const filter = await openFilter(column);
      expect(filter.getByRole('textbox', { name })).toBeInTheDocument();
    });

  it('says when a filter is active', () => {
    show({ filters: { name: { type: 'text', value: 'Apollo' } }, onFiltersChange: () => {} });
    expect(screen.getByRole('button', { name: 'Filter Project, active' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter Status' })).toBeInTheDocument();
  });
}
