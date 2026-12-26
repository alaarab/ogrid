import { describe, expect, test } from 'bun:test';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { readXlsx, Workbook } from '../workbook';
import { XlsxWorkbookGrid } from '../XlsxWorkbookGrid';
import type { XlsxWorkbookDocument } from '../xlsxDocument';

function cellAt(row: number, column: number): HTMLElement {
  const cell = document.querySelectorAll('tbody tr[data-row-id]')[row]?.querySelectorAll('td[data-column-id] [data-row-index][data-col-index]')[column];
  if (!(cell instanceof HTMLElement)) throw new Error(`no cell at ${row},${column}`);
  return cell;
}

async function open() {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('S');
  sheet.addRows([['Qty', 'Rate', 'Paid', 'Code', 'Note'], [1, 0.5, true, 'x', 'first'], [2, 0.25, false, 'y', 'second'], [3, 0.1, true, 'z', 'third']]);
  sheet.getColumn(2).numFmt = '0.0%';
  sheet.getColumn(4).numFmt = '@';
  let doc: XlsxWorkbookDocument | undefined;
  render(<XlsxWorkbookGrid workbook={workbook} height={400} editable onDocument={(d) => { doc = d; }} />);
  await waitFor(() => expect(cellAt(0, 0)).toHaveTextContent('1'));
  const state = () => { const s = doc?.sheet('S'); if (!s) throw new Error('no sheet'); return s; };
  const column = (index: number) => state().columns[index]?.columnId ?? '';
  return {
    doc: () => doc as XlsxWorkbookDocument,
    value: (row: number, col: number) => state().rows[row]?.[column(col)],
    numFmt: (row: number, col: number) => state().styleAt(state().rows[row]?.__rowIdx ?? -1, column(col))?.numFmt,
  };
}

async function edit(row: number, column: number): Promise<HTMLInputElement> {
  fireEvent.pointerDown(cellAt(row, column));
  fireEvent.doubleClick(cellAt(row, column));
  return waitFor(() => {
    const input = document.querySelector('tbody input:not([type="checkbox"]), tbody textarea');
    expect(input).toBeInTheDocument();
    return input as HTMLInputElement;
  });
}

async function type(row: number, column: number, text: string) {
  const input = await edit(row, column);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(document.querySelector('tbody input:not([type="checkbox"]), tbody textarea')).toBeNull());
}

describe('typing in an Excel sheet', () => {
  test('a column of numbers or truth values takes anything', async () => {
    const { value } = await open();
    await type(0, 0, 'n/a');
    await type(0, 2, 'maybe');
    await type(1, 2, 'true');
    expect([value(0, 0), value(0, 2), value(1, 2)]).toEqual(['n/a', 'maybe', true]);
    expect(cellAt(0, 0)).toHaveTextContent('n/a');
    expect(cellAt(1, 2)).toHaveTextContent('TRUE');
  });

  test('a number brings its format along, and one undo takes both back', async () => {
    const { doc, value, numFmt } = await open();
    await type(0, 4, '$1,200.50');
    expect([value(0, 4), numFmt(0, 4)]).toEqual([1200.5, '"$"#,##0.00']);
    expect(cellAt(0, 4)).toHaveTextContent('$1,200.50');
    expect(cellAt(0, 4).querySelector('span')?.style.textAlign).toBe('right');
    act(() => { doc().undo('S'); });
    expect([value(0, 4), numFmt(0, 4)]).toEqual(['first', undefined]);
  });

  test('percentages are edited as percentages', async () => {
    const { value } = await open();
    const input = await edit(0, 1);
    expect(input.value).toBe('50%');
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(value(0, 1)).toBe(0.2));
    expect(cellAt(0, 1)).toHaveTextContent('20.0%');
  });

  test('text cells keep what is typed, and text that looks like a number is edited as text', async () => {
    const { value } = await open();
    await type(0, 3, '007');
    await type(0, 4, "'007");
    expect([value(0, 3), value(0, 4)]).toEqual(['007', '007']);
    const input = await edit(0, 4);
    expect(input.value).toBe("'007");
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(value(0, 4)).toBe('007');
  });

  test('an apostrophe keeps a formula as text', async () => {
    const { doc, value } = await open();
    await type(0, 4, "'=1+1");
    expect(cellAt(0, 4).textContent).toBe('=1+1');
    expect(doc().getValue('S', 0, 'E')).toBe('=1+1');
    const input = await edit(0, 4);
    expect(input.value).toBe("'=1+1");
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(cellAt(0, 4).textContent).toBe('=1+1');
    await type(1, 4, '=LEN(E2)');
    expect(cellAt(1, 4).textContent).toBe('4');
    const saved = readXlsx(await (await doc().toBlob()).arrayBuffer()).getWorksheet('S');
    expect([saved?.getCell('E2').value, saved?.getCell('E2').style.quotePrefix]).toEqual(['=1+1', true]);
    act(() => { doc().undo('S'); doc().undo('S'); });
    expect(value(0, 4)).toBe('first');
  });
});

describe('copy, cut and fill in an Excel sheet', () => {
  function clipboard(type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}): Record<string, string> {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData: (format: string, value: string) => { data[format] = value; }, getData: (format: string) => data[format] ?? '' } });
    fireEvent(cellAt(0, 0), event);
    return data;
  }
  const select = (row: number, column: number) => {
    fireEvent.pointerDown(cellAt(row, column));
    fireEvent.mouseDown(cellAt(row, column));
    fireEvent.mouseUp(cellAt(row, column));
  };

  test('a copied formula supplies its result to HTML and Paste Values', async () => {
    const { value } = await open();
    await type(0, 4, '=40+2');
    await waitFor(() => expect(cellAt(0, 4)).toHaveTextContent('42'), { timeout: 1000 });
    select(0, 4);
    const data = clipboard('copy');
    expect(data['text/plain']).toBe('=40+2');
    expect(data['text/html']).toContain('<td>42</td>');
    select(1, 4);
    fireEvent.keyDown(cellAt(1, 4), { key: 'v', ctrlKey: true, shiftKey: true });
    clipboard('paste', data);
    await waitFor(() => expect(value(1, 4)).toBe(42), { timeout: 1000 });
  });

  test('a cut blank clears the destination', async () => {
    const { value } = await open();
    await type(0, 4, '');
    select(0, 4);
    const data = clipboard('cut');
    select(1, 4);
    clipboard('paste', data);
    await waitFor(() => expect(value(1, 4)).toBe(''), { timeout: 1000 });
  });

  test('paste values only keeps external formula text literal through export', async () => {
    const { doc } = await open();
    select(0, 4);
    fireEvent.keyDown(cellAt(0, 4), { key: 'v', ctrlKey: true, shiftKey: true });
    clipboard('paste', { 'text/plain': '=1+2' });
    await waitFor(() => expect(cellAt(0, 4).textContent).toBe('=1+2'));
    expect(doc().getValue('S', 0, 'E')).toBe('=1+2');
    const exported = await doc().toWorkbook();
    expect(exported.getWorksheet('S')?.getCell('E2').value).toBe('=1+2');
  });

  test('a copy keeps the kind of value and brings the format', async () => {
    const { value, numFmt } = await open();
    await type(0, 4, '3/4/2024');
    await type(1, 4, "'007");
    for (const [from, to] of [[0, 2], [1, 3]] as const) {
      select(from, 4);
      const copied = clipboard('copy');
      select(from, to);
      clipboard('paste', copied);
    }
    expect([value(0, 2), numFmt(0, 2)]).toEqual([new Date('2024-03-04T00:00:00Z'), 'mm-dd-yy']);
    expect([value(1, 3), numFmt(1, 3)]).toEqual(['007', undefined]);
    select(0, 1);
    clipboard('paste', { 'text/plain': '12\t' });
    expect(value(0, 1)).toBe(0.12);
  });

  test('formulas follow a cell that is cut, and the grid keeps its place', async () => {
    const { doc, value } = await open();
    await type(0, 4, '=A2*10');
    await waitFor(() => expect(cellAt(0, 4)).toHaveTextContent('10'));
    const region = cellAt(0, 0).closest('table');
    select(0, 0);
    const data = clipboard('cut');
    select(1, 4);
    clipboard('paste', data);
    await waitFor(() => expect([value(0, 0), value(1, 4), value(0, 4)]).toEqual(['', 1, '=E3*10']));
    await waitFor(() => expect(cellAt(0, 4)).toHaveTextContent('10'));
    expect(cellAt(0, 0).closest('table')).toBe(region);
    act(() => { doc().undo('S'); });
    expect([value(0, 0), value(1, 4), value(0, 4)]).toEqual([1, 'second', '=A2*10']);
  });
});
