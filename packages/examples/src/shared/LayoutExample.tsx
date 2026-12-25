import { useEffect, useRef, useState, type ElementType } from 'react';
import type { IColumnDef, IColumnGroupDef, ICellValueChangedEvent } from '@alaarab/ogrid-react';
import { DatePickerEditor, DateTimePickerEditor, SliderEditor } from '@alaarab/ogrid-react-inputs';

const params = new URLSearchParams(window.location.search);

type Row = { id: number } & Record<string, unknown>;

const choices = Array.from({ length: 30 }, (_, i) => `Choice ${i + 1}`);
const initial = Array.from({ length: 300 }, (_, id): Row => ({
  id, name: `Row ${id + 1}`, choice: 'Choice 1', search: 'Choice 1', due: '2026-03-10', at: '2026-03-10 09:30', progress: 40, total: id * 10,
  ...Object.fromEntries(Array.from({ length: 8 }, (_v, i) => [`c${i}`, `${id + 1}.${i}`])),
}));
const column = (columnId: string, name: string, more: Partial<IColumnDef<Row>> = {}): IColumnDef<Row> =>
  ({ columnId, name, editable: true, defaultWidth: 120, ...more });
const columns: IColumnDef<Row>[] = [
  column('name', 'Name', { pinned: 'left', filterable: params.has('nofilter') ? undefined : { type: 'text' } }),
  column('choice', 'Choice', { cellEditor: 'select', cellEditorParams: { values: choices } }),
  column('search', 'Search', { cellEditor: 'richSelect', cellEditorParams: { values: choices } }),
  column('due', 'Due', { cellEditor: DatePickerEditor }),
  column('at', 'At', { cellEditor: DateTimePickerEditor }),
  column('progress', 'Progress', { cellEditor: SliderEditor }),
  ...Array.from({ length: 8 }, (_, i) => column(`c${i}`, `C${i}`)),
  column('total', 'Total', { type: 'numeric', pinned: 'right' }),
];

const grouped: (IColumnDef<Row> | IColumnGroupDef<Row>)[] = [{ headerName: 'Item', children: columns.slice(0, 2) }, ...columns.slice(2, 6), { headerName: 'Values', children: columns.slice(6) }];

/**
 * The grid of e2e/layout.spec.ts, for what only a browser can check. The page
 * address chooses: ?layout, &dialog (inside a modal <dialog>), &rtl, &virtual=<row height>,
 * &nofilter (no column has a filter), &plain (nothing around the grid has a height), &frozen (two frozen rows), &flex (next to something else in a flex row),
 * &groups (column letters and a row of column groups above the names), &reorder (columns can be dragged),
 * &embed=shadow|iframe (see embed.ts).
 */
export function LayoutExample({ Grid }: { Grid: ElementType }) {
  const rowHeight = Number(params.get('virtual'));
  const [data, setData] = useState(initial);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (params.has('rtl')) document.documentElement.dir = 'rtl';
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  }, []);
  const grid = (
    <Grid columns={params.has('groups') ? grouped : columns} cellReferences={params.has('groups')} data={data} getRowId={(row: Row) => row.id} editable rowSelection="multiple" showRowNumbers columnChooser columnReorder={params.has('reorder')} cellNotesEditable frozenRows={params.has('frozen') ? 2 : undefined}
      virtualScroll={rowHeight ? { enabled: true, paginate: false, rowHeight } : undefined}
      onCellValueChanged={(e: ICellValueChangedEvent<Row>) => setData((prev) => prev.map((row) => (row.id === e.item.id ? { ...row, [e.columnId]: e.newValue } : row)))} />
  );
  if (params.has('plain')) return grid;
  const box = <div style={rowHeight ? { height: 420, display: 'flex', flexDirection: 'column' } : undefined}>{grid}</div>;
  if (params.has('flex')) return <div style={{ display: 'flex' }}><nav style={{ width: 120 }}>Menu</nav><main style={{ flex: 1 }}>{grid}</main></div>;
  return params.has('dialog') ? <dialog ref={dialogRef} style={{ width: '90vw' }}>{box}</dialog> : box;
}
