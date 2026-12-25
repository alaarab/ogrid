/**
 * Shared tests for what the grid opens on top of itself (menus, dropdowns,
 * filters, popover editors, notes): where it is rendered, what it is called,
 * which keys open it, and that leaving an editor untouched writes nothing.
 * Each UI package calls createOverlayTests(OGrid).
 */
import * as React from 'react';
import { render, fireEvent, act, screen, waitFor } from '@testing-library/react';
import type { IOGridProps, IColumnDef, ICellEditorProps } from '../types';

interface Row { id: number; name: string; status: string | null; owner: string; done: boolean; due: string }

const rows: Row[] = [1, 2, 3].map((id) => ({ id, name: `Row ${id}`, status: id === 2 ? null : 'Open', owner: 'Ann', done: false, due: '2024-01-10T09:30:00Z' }));

function DueEditor({ value, onValueChange, onCommit }: ICellEditorProps<Row>) {
  return (
    <>
      <input aria-label="Due text" value={String(value ?? '')} onChange={(e) => onValueChange(e.target.value)} />
      <button type="button" onClick={onCommit}>Save</button>
    </>
  );
}

const columns: IColumnDef<Row>[] = [
  { columnId: 'name', name: 'Name', sortable: true, filterable: { type: 'text' }, pinned: 'left' },
  { columnId: 'status', name: 'Status', editable: true, cellEditor: 'select', cellEditorParams: { values: ['Open', 'Closed'] } },
  { columnId: 'owner', name: 'Owner', editable: true, cellEditor: 'richSelect', cellEditorParams: { values: ['Ann', 'Bob', 'Cid'] } },
  { columnId: 'done', name: 'Done', editable: true, cellEditor: 'checkbox' },
  { columnId: 'due', name: 'Due', type: 'date', editable: true, cellEditor: DueEditor },
];

export function createOverlayTests(OGrid: unknown): void {
  const Grid = OGrid as React.ComponentType<IOGridProps<Row>>;

  function show(props: Partial<IOGridProps<Row>> = {}, container?: HTMLElement) {
    const onCellValueChanged = jest.fn();
    const view = render(
      <Grid {...({ data: rows, columns, getRowId: (row: Row) => row.id, editable: true, onCellValueChanged, columnChooser: true, ...props } as IOGridProps<Row>)} />,
      container ? { container } : undefined,
    );
    const content = (row: number, columnId: string) => {
      const el = view.container.querySelector<HTMLElement>(`tr[data-row-id="${row}"] td[data-column-id="${columnId}"] [data-row-index]`);
      if (!el) throw new Error(`No cell ${row} ${columnId}`);
      return el;
    };
    const edit = (row: number, columnId: string) => act(() => { fireEvent.doubleClick(content(row, columnId)); });
    return { ...view, onCellValueChanged, content, edit };
  }

  type Shown = ReturnType<typeof show>;
  const overlays: [string, (grid: Shown) => void, () => Promise<HTMLElement> | HTMLElement][] = [
    ['context menu', (grid) => fireEvent.contextMenu(grid.content(1, 'status')), () => screen.findByRole('menuitem', { name: /Copy/ })],
    ['column menu', () => fireEvent.click(screen.getByRole('button', { name: 'Name column options' })), () => screen.findByRole('menu', { name: 'Name column options' })],
    ['column filter', () => fireEvent.click(screen.getByRole('button', { name: 'Filter Name' })), () => screen.findByRole('textbox', { name: 'Filter Name' })],
    ['column chooser', () => fireEvent.click(screen.getByRole('button', { name: /column visibility/i })), () => screen.findByRole('dialog', { name: 'Column visibility' })],
    ['select editor', (grid) => grid.edit(1, 'status'), () => screen.findByRole('option', { name: 'Closed' })],
    ['rich select editor', (grid) => grid.edit(1, 'owner'), () => screen.findByRole('option', { name: 'Bob' })],
    ['popover editor', (grid) => grid.edit(1, 'due'), () => screen.findByLabelText('Due text')],
  ];

  describe('in a modal dialog', () => {
    // Everything outside a modal <dialog> is under it and can't be clicked.
    it.each(overlays)('the %s opens inside the dialog, not inside the grid', async (_name, open, find) => {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('open', '');
      const host = document.createElement('div');
      dialog.appendChild(host);
      document.body.appendChild(dialog);
      const grid = show({}, host);
      open(grid);
      const overlay = await find();
      expect(dialog.contains(overlay)).toBe(true);
      expect(host.contains(overlay)).toBe(false);
      grid.unmount();
      dialog.remove();
    });

    it('Escape in the context menu is taken, so it does not close the dialog too', async () => {
      const { content } = show();
      fireEvent.contextMenu(content(1, 'status'));
      await screen.findByRole('menuitem', { name: /Copy/ });
      expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false);
      expect(screen.queryByRole('menuitem', { name: /Copy/ })).toBeNull();
    });
  });

  it('the Menu key opens the context menu of the active cell', async () => {
    const { container } = show();
    // The key sends `contextmenu` to the focused element, which is the <td>.
    const cell = container.querySelector('tr[data-row-id="2"] td[data-column-id="status"]') as HTMLElement;
    fireEvent.contextMenu(cell);
    expect(await screen.findByRole('menuitem', { name: /Copy/ })).toBeInTheDocument();
  });

  it('the keyboard scrolls a long menu to the focused item', async () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
    try {
      const { content } = show();
      fireEvent.contextMenu(content(1, 'status'));
      const item = await screen.findByRole('menuitem', { name: /Copy/ });
      fireEvent.keyDown(item, { key: 'End' });
      expect(document.activeElement).toHaveAttribute('role', 'menuitem');
      expect(scrolled[scrolled.length - 1]).toBe(document.activeElement);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it.each([['status', 'combobox', 'Status'], ['owner', 'combobox', 'Owner'], ['done', 'checkbox', 'Done'], ['due', 'dialog', 'Due']])(
    'the %s editor is a %s named %s', async (columnId, role, name) => {
      const { edit } = show();
      edit(1, columnId);
      expect(await screen.findByRole(role, { name })).toBeInTheDocument();
    });

  it('Enter in an untouched editor writes nothing, also for a blank cell', async () => {
    const { edit, onCellValueChanged } = show();
    edit(2, 'status');
    fireEvent.keyDown(await screen.findByRole('combobox', { name: 'Status' }), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Status' })).toBeNull());
    edit(1, 'due');
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByLabelText('Due text')).toBeNull());
    expect(onCellValueChanged).not.toHaveBeenCalled();
  });

  it('a popover editor saves what was typed', async () => {
    const { edit, onCellValueChanged } = show();
    edit(1, 'due');
    fireEvent.change(await screen.findByLabelText('Due text'), { target: { value: '2024-02-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onCellValueChanged).toHaveBeenCalledTimes(1));
    expect(onCellValueChanged.mock.calls[0][0]).toMatchObject({ columnId: 'due', newValue: '2024-02-01T00:00:00.000Z' });
  });

  it('closing a filter with Apply gives focus back to its button', async () => {
    show();
    const trigger = screen.getByRole('button', { name: /^Filter Name/ });
    trigger.focus();
    fireEvent.click(trigger);
    const input = await screen.findByRole('textbox', { name: 'Filter Name' });
    fireEvent.change(input, { target: { value: 'Row 1' } });
    const apply = screen.getByRole('button', { name: 'Apply' });
    apply.focus();
    fireEvent.click(apply);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Filter Name/ })));
  });

  it('describes the grid with aria-describedby', () => {
    show({ 'aria-label': 'Orders', 'aria-describedby': 'help' });
    expect(screen.getByRole('grid', { name: 'Orders' })).toHaveAttribute('aria-describedby', 'help');
  });

  describe('right to left', () => {
    afterEach(() => { document.documentElement.style.direction = ''; });

    it('ArrowLeft goes to the next column', () => {
      const { container, content } = show();
      const grid = container.querySelector('[role="region"]') as HTMLElement;
      const active = () => container.querySelector('td[tabindex="0"], [data-active-cell]')?.closest('td')?.getAttribute('data-column-id');
      fireEvent.pointerDown(content(1, 'status'));
      fireEvent.mouseDown(content(1, 'status'), { button: 0 });
      expect(active()).toBe('status');
      grid.style.direction = 'rtl';
      fireEvent.keyDown(grid, { key: 'ArrowLeft' });
      expect(active()).toBe('owner');
      fireEvent.keyDown(grid, { key: 'ArrowRight' });
      fireEvent.keyDown(grid, { key: 'ArrowRight' });
      expect(active()).toBe('name');
    });

    it('pinned cells have an offset at the side the row starts on', () => {
      const { container } = show();
      const pinned = container.querySelector('tr[data-row-id="1"] td[data-column-id="name"]') as HTMLElement;
      expect(pinned.style.left).toBe('0px');
      expect(pinned.style.insetInlineStart).toMatch(/^0(px)?$/);
    });
  });
}
