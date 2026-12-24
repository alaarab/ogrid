import '@testing-library/jest-dom';
import { describe, expect, test } from 'bun:test';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { saveXlsx, Workbook } from '../workbook';
import { XlsxWorkbookGrid } from '../XlsxWorkbookGrid';
import { workbookFromBlob } from '../loadWorkbook';
import type { XlsxWorkbookDocument } from '../xlsxDocument';
import { partsOf } from '../workbook/__tests__/helpers';

const MEETING = new Date('2024-01-10T14:30:00Z');

/** When: dates, one with a time. Year: a formula on it. Code: text cells. */
async function dateWorkbook(): Promise<Workbook> {
  const wb = new Workbook();
  const ws = wb.addWorksheet('Dates');
  ws.addRow(['When', 'Year', 'Code']);
  ws.addRow([MEETING, { formula: 'YEAR(A2)', result: 2024 }, '00123']);
  ws.addRow([new Date('2024-02-20T00:00:00Z'), { formula: 'YEAR(A3)', result: 2024 }, '00456']);
  ws.getColumn(1).numFmt = 'yyyy-mm-dd hh:mm';
  ws.getColumn(3).numFmt = '@';
  return workbookFromBlob(await saveXlsx(wb));
}

function cellAt(row: number, column: number): HTMLElement {
  const cell = document.querySelectorAll('tbody tr[data-row-id]')[row]?.querySelectorAll('td[data-column-id] [data-row-index][data-col-index]')[column];
  if (!(cell instanceof HTMLElement)) throw new Error(`no cell at ${row},${column}`);
  return cell;
}

async function setup() {
  let doc: XlsxWorkbookDocument | undefined;
  render(<XlsxWorkbookGrid workbook={await dateWorkbook()} height={400} editable onDocument={(d) => { doc = d; }} />);
  await waitFor(() => expect(screen.getByText('00123')).toBeInTheDocument());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const value = (row: number, column: number) => {
    const sheet = doc?.sheet('Dates');
    return sheet?.rows[row]?.[sheet.columns[column]?.columnId ?? ''];
  };
  return { doc: () => { if (!doc) throw new Error('document not reported'); return doc; }, value };
}

async function editCell(row: number, column: number): Promise<HTMLInputElement> {
  fireEvent.pointerDown(cellAt(row, column));
  fireEvent.doubleClick(cellAt(row, column));
  return waitFor(() => {
    const input = document.querySelector('tbody input:not([type="checkbox"]), tbody textarea');
    expect(input).toBeInTheDocument();
    return input as HTMLInputElement;
  });
}

describe('xlsx date cells', () => {
  test('an edited date stays a Date with its time, for formulas and for the saved file', async () => {
    const { doc, value } = await setup();
    const input = await editCell(0, 0);
    expect(input.value).toBe('2024-01-10 14:30');
    fireEvent.change(input, { target: { value: '2025-03-04 09:15' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(value(0, 0)).toEqual(new Date('2025-03-04T09:15:00Z')));
    await waitFor(() => expect(cellAt(0, 1).textContent).toBe('2025'));

    const saved = await workbookFromBlob(await doc().toBlob());
    expect(saved.getWorksheet('Dates')?.getCell('A2').value).toEqual(new Date('2025-03-04T09:15:00Z'));
    expect(saved.getWorksheet('Dates')?.getCell('A2').numFmt).toBe('yyyy-mm-dd hh:mm');
  });

  test('opening the editor and pressing Enter changes nothing', async () => {
    const { value } = await setup();
    fireEvent.keyDown(await editCell(0, 0), { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('tbody input:not([type="checkbox"]), tbody textarea') === null).toBe(true));
    expect(value(0, 0)).toEqual(MEETING);
  });

  test('a time goes into the file as a part of a day', async () => {
    const wb = new Workbook();
    const ws = wb.addWorksheet('Dates');
    ws.addRows([['Start'], [0.5], [0.25]]);
    ws.getColumn(1).numFmt = 'h:mm';
    let doc: XlsxWorkbookDocument | undefined;
    render(<XlsxWorkbookGrid workbook={await workbookFromBlob(await saveXlsx(wb))} height={400} editable onDocument={(d) => { doc = d; }} />);
    await screen.findByText('12:00');
    const input = await editCell(0, 0);
    fireEvent.change(input, { target: { value: '14:30' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('14:30')).toBeInTheDocument();
    const xml = partsOf(new Uint8Array(await (await doc!.toBlob()).arrayBuffer()))['xl/worksheets/sheet1.xml'];
    expect(Number(/<c r="A2"[^>]*><v>([^<]*)</.exec(xml ?? '')?.[1])).toBeCloseTo(14.5 / 24, 9);
  });

  test('a day that does not exist stays as typed', async () => {
    const { value } = await setup();
    const input = await editCell(1, 0);
    fireEvent.change(input, { target: { value: '2025-02-30' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(value(1, 0)).toBe('2025-02-30'));
  });

  test('digits typed into a cell formatted as text keep their zeros', async () => {
    const { value } = await setup();
    const input = await editCell(0, 2);
    fireEvent.change(input, { target: { value: '00789' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(value(0, 2)).toBe('00789'));
  });

  test('copying a date copies its time', async () => {
    await setup();
    fireEvent.pointerDown(cellAt(0, 0));
    await waitFor(() => expect(cellAt(0, 0)).toHaveAttribute('data-active-cell', 'true'));
    let copied = '';
    const clipboardData = { setData: (type: string, text: string) => { if (type === 'text/plain') copied = text; }, getData: () => '' };
    fireEvent.copy(document.querySelector('[role="region"]') as HTMLElement, { clipboardData });
    expect(copied.trim()).toBe('2024-01-10 14:30');
  });
});
