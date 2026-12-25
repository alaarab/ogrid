import '@testing-library/jest-dom';
import { expect, test } from 'bun:test';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { saveXlsx, Workbook } from '../workbook';
import { XlsxWorkbookGrid } from '../XlsxWorkbookGrid';
import { XlsxWorkbookDocument } from '../xlsxDocument';
import { workbookFromBlob } from '../loadWorkbook';

test('hidden worksheet rows stay hidden through insert, delete and undo', async () => {
  const wb = new Workbook();
  const ws = wb.addWorksheet('Data');
  ws.addRows([['Name'], ['ordinary'], ['secret'], ['last']]);
  ws.getRow(3).hidden = true;
  let doc: XlsxWorkbookDocument | undefined;
  render(<XlsxWorkbookGrid workbook={wb} height={400} editable onDocument={d => { doc = d; }} />);
  await screen.findByText('ordinary');
  expect(screen.queryByText('secret')).toBeNull();
  await act(async () => { doc!.insertRows('Data', 1); });
  expect(screen.queryByText('secret')).toBeNull();
  expect(screen.getByText('ordinary')).toBeInTheDocument();
  await act(async () => { doc!.deleteRows('Data', 0); });
  expect(screen.queryByText('secret')).toBeNull();
  expect(screen.queryByText('ordinary')).toBeNull();
  expect(screen.getByText('last')).toBeInTheDocument();
  await act(async () => { doc!.undo('Data'); doc!.undo('Data'); });
  expect(screen.queryByText('secret')).toBeNull();
  expect(screen.getByText('ordinary')).toBeInTheDocument();
});

test.each(['Insert 2 columns left', 'Insert 2 columns right', 'Delete 2 columns'])('%s exports as one Undo/Redo action', async (label) => {
  const wb = new Workbook();
  wb.addWorksheet('Data').addRows([['Name', 'Qty', 'Price', 'Total'], ['one', 2, 3, 6]]);
  const input = await workbookFromBlob(await saveXlsx(wb));
  let doc: XlsxWorkbookDocument | undefined;
  const { container } = render(<XlsxWorkbookGrid workbook={input} height={400} editable onDocument={(d) => { doc = d; }} />);
  await screen.findByText('one');
  fireEvent.pointerDown(container.querySelector('thead [data-col-header-index="1"]') as HTMLElement, { button: 0 });
  fireEvent.pointerDown(container.querySelector('thead [data-col-header-index="2"]') as HTMLElement, { button: 0, shiftKey: true });
  // Column 0 has the row numbers.
  const cell = container.querySelector('[data-row-index="0"][data-col-index="2"]') as HTMLElement;
  fireEvent.contextMenu(cell);
  fireEvent.click(await screen.findByText(label));
  // The sheet's own 4 columns have blank ones after them.
  const length = label.startsWith('Delete') ? 24 : 28;
  await waitFor(() => expect(doc?.sheet('Data')?.columns).toHaveLength(length));
  if (!doc) throw new Error('Missing document');
  const values = async () => (await workbookFromBlob(await doc!.toBlob())).getWorksheet('Data')?.getRow(2).values;
  const changed = label.startsWith('Delete') ? [undefined, 'one', 6] : label.endsWith('left')
    ? [undefined, 'one', undefined, undefined, 2, 3, 6] : [undefined, 'one', 2, 3, undefined, undefined, 6];
  expect(await values()).toEqual(changed);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(doc?.sheet('Data')?.columns).toHaveLength(26));
  expect(await values()).toEqual([undefined, 'one', 2, 3, 6]);
  fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
  await waitFor(() => expect(doc?.sheet('Data')?.columns).toHaveLength(length));
  expect(await values()).toEqual(changed);
});

test('editable XLSX menus persist structure changes, and Undo restores the worksheet', async () => {
  const wb = new Workbook();
  wb.addWorksheet('Data').addRows([['Name', 'Qty'], ['one', 1], ['two', 2]]);
  let doc: XlsxWorkbookDocument | undefined;
  render(<XlsxWorkbookGrid workbook={wb} height={400} editable onDocument={(d) => { doc = d; }} />);
  const menu = async (text: string) => {
    const cell = screen.getByText(text).closest('[data-row-index]');
    if (!cell) throw new Error('Missing data cell');
    fireEvent.pointerDown(cell);
    fireEvent.contextMenu(cell);
    await screen.findByText('Insert row above');
  };
  await screen.findByText('two');
  await menu('two');
  fireEvent.click(screen.getByText('Insert row above'));
  await waitFor(() => expect(doc?.sheet('Data')?.rows).toHaveLength(100));
  await menu('two');
  fireEvent.click(screen.getByText('Insert column left'));
  await waitFor(() => expect(doc?.sheet('Data')?.columns).toHaveLength(27));
  if (!doc) throw new Error('Missing document');
  const out = await workbookFromBlob(await doc.toBlob());
  expect(out.getWorksheet('Data')?.getCell('B4').value).toBe('two');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(doc?.sheet('Data')?.columns).toHaveLength(26));
  await menu('two');
  fireEvent.click(screen.getByText('Delete row'));
  await waitFor(() => expect(screen.queryByText('two')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('two');
});

test('limits notify the host and show a notice, while read-only XLSX menus omit structural actions', async () => {
  const wb = new Workbook();
  wb.addWorksheet('Data').addRows([['Name', 'Qty'], ['one', 1], ['two', 2]]);
  const notices: unknown[] = [];
  render(<XlsxWorkbookGrid workbook={wb} height={400} limits={{ maxRows: 2 }} onTruncated={(notice) => { notices.push(notice); }} />);
  await screen.findByText('one');
  expect(screen.getByText(/Showing 1 of 3 rows/)).toBeInTheDocument();
  expect(notices).toEqual([{ sheetName: 'Data', loadedRows: 1, loadedColumns: 2, rowCount: 3, columnCount: 2 }]);
  const cell = screen.getByText('one').closest('[data-row-index]');
  if (!cell) throw new Error('Missing data cell');
  fireEvent.pointerDown(cell);
  fireEvent.contextMenu(cell);
  await screen.findByText('Copy');
  expect(screen.queryByText('Insert row above')).not.toBeInTheDocument();
  expect(screen.queryByText('Delete column')).not.toBeInTheDocument();
});
