/** Undo and redo over many structure edits, for which the document keeps only what was edited. */
import { describe, expect, test } from 'bun:test';
import { readXlsx, Workbook, writeXlsx } from '../workbook';
import { XlsxWorkbookDocument } from '../xlsxDocument';

const COLUMNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const BOLD = { font: { bold: true } };

function book(): Workbook {
  const workbook = new Workbook();
  for (const name of ['One', 'Two']) {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(['Name', 'Amount', 'Double', 'Note', 'Day']);
    for (let r = 2; r <= 12; r++) sheet.addRow([`n${r}`, r, { formula: `B${r}*2`, result: r * 2 }, r % 3 ? null : 'x', new Date(Date.UTC(2026, 0, r))]);
    sheet.getCell('A14').value = { richText: [{ text: 'rich' }, { font: { bold: true }, text: ' text' }] };
    sheet.getCell('B14').value = { formula: `SUM(${name === 'One' ? 'Two' : 'One'}!B2:B12)`, result: 77 };
    sheet.getCell('B3').style = { ...BOLD, numFmt: '0.00' };
    sheet.mergeCells('D5:E6');
    sheet.getCell('A3').note = 'A note';
    sheet.getCell('B4').dataValidation = { type: 'whole', operator: 'between', formulae: [1, 9] };
    sheet.getColumn(2).width = 20;
  }
  return workbook;
}

/** Everything the grid shows and a file would hold. */
function stateOf(document: XlsxWorkbookDocument): string {
  const sheets = ['One', 'Two'].filter((name) => document.isLoaded(name)).map((name) => {
    const state = document.sheet(name)!;
    return {
      name, rows: state.rows, styles: [...state.styles].sort(([a], [b]) => a.localeCompare(b)), merges: state.merges, notes: state.notes, rules: state.dataValidations,
      columns: state.columns.map(({ columnId }) => columnId),
    };
  });
  const file = document.toWorkbook().worksheets.map((sheet) => {
    const cells: unknown[] = [];
    sheet.eachRow((row) => { row.eachCell((cell) => { cells.push([cell.address, cell.formula ?? cell.value, cell.style, cell.note, cell.dataValidation]); }); });
    return { cells, merges: sheet.merges, widths: [1, 2, 3].map((column) => sheet.getColumn(column).width) };
  });
  return JSON.stringify({ sheets, file });
}

describe('undo and redo', () => {
  test('fresh sheets do not retain processed moves or reuse removed sheet ids', () => {
    const workbook = new Workbook();
    workbook.addWorksheet('S').addRow([1]);
    const removed = workbook.addWorksheet('Old');
    workbook.removeWorksheet(removed);
    const doc = new XlsxWorkbookDocument(workbook, { headerRow: 'none' });
    for (let i = 0; i < 500; i++) {
      doc.insertRows('S', 0);
      doc.deleteRows('S', 0);
    }
    const saved = doc.toWorkbook();
    expect(saved.getWorksheet('S')!.getCell('A1').value).toBe(1);
    expect(saved.moves).toHaveLength(0);
    expect(saved.addWorksheet('New').id).toBeGreaterThan(removed.id);
  });

  test('an unopened sheet follows compensating edits before and after saving', () => {
    const source = new Workbook();
    source.addWorksheet('Data').addRow([42]);
    source.addWorksheet('Total').getCell('A1').value = { formula: 'Data!A1', result: 42 };
    const workbook = readXlsx(writeXlsx(source));
    const data = workbook.getWorksheet('Data')!;
    data.insertRow(1, []);
    data.deleteRows(1, 1);
    data.insertRow(1, []);
    expect(workbook.getWorksheet('Total')!.opened).toBeUndefined();
    const copy = workbook.clone();
    expect(copy.getWorksheet('Total')!.getCell('A1').formula).toBe('Data!A2');
    expect(copy.moves).toHaveLength(0);
    const formula = () => readXlsx(writeXlsx(workbook)).getWorksheet('Total')!.getCell('A1').formula;
    expect(formula()).toBe('Data!A2');
    expect(workbook.moves).toHaveLength(0);
    data.deleteRows(1, 1);
    expect(formula()).toBe('Data!A1');
    expect(workbook.moves).toHaveLength(0);
  });

  test('unsaved moves stay bounded while imported sheets catch up', () => {
    const source = new Workbook();
    source.addWorksheet('Data').addRow([1]);
    source.addWorksheet('Summary').getCell('A1').value = { formula: 'Data!A1', result: 1 };
    const workbook = readXlsx(writeXlsx(source));
    const data = workbook.getWorksheet('Data')!;
    data.insertRow(1, []);
    for (let i = 0; i < 60; i++) {
      data.insertRow(1, []);
      data.deleteRows(1, 1);
    }
    expect(workbook.moves.length).toBeLessThanOrEqual(100);
    expect(workbook.getWorksheet('Summary')!.getCell('A1').formula).toBe('Data!A2');
    expect(readXlsx(writeXlsx(workbook)).getWorksheet('Summary')!.getCell('A1').formula).toBe('Data!A2');
    data.deleteRows(1, 1);
    expect(workbook.getWorksheet('Summary')!.getCell('A1').formula).toBe('Data!A1');
  });

  for (const seed of [1, 2, 3, 4, 5, 6]) test(`give back every state, seed ${seed}`, async () => {
    let random = seed;
    const pick = (count: number) => { random = (random * 1103515245 + 12345) % 2147483648; return Math.floor(random / 65536) % count; };
    const document = new XlsxWorkbookDocument(book());
    document.sheet('One');
    const states = [stateOf(document)];
    let at = 0;
    const edit = async () => {
      const name = pick(3) ? 'One' : 'Two';
      const state = document.sheet(name)!;
      const [row, column] = [pick(state.rows.length), pick(state.columns.length)];
      const cell = { rowId: row, columnId: COLUMNS[column] as string };
      const selection = { rowIds: [row, Math.min(row + 1, state.rows.length - 1)], columnIds: [cell.columnId] };
      const before = document.version;
      switch (pick(12)) {
        case 0: case 1: document.insertRows(name, row, 1 + pick(2)); break;
        case 2: document.insertColumns(name, column); break;
        case 3: if (state.rows.length > 6) document.deleteRows(name, row); break;
        case 4: if (state.columns.length > 3) document.deleteColumns(name, column); break;
        case 5: if (row > 2 && state.rows.length > 8) document.deleteRows(name, [0, 2]); break;
        case 6: document.applyStyle(name, selection, { kind: 'bold' }); break;
        case 7: document.mergeCells(name, { rowIds: selection.rowIds, columnIds: [cell.columnId, COLUMNS[Math.min(column + 1, state.columns.length - 1)] as string] }); break;
        case 8: document.unmergeCells(name, selection); break;
        case 9: document.setNotes(name, [...state.notes.slice(1), { ...cell, text: `note ${random}` } as never]); break;
        default: document.setCellValues(name, [{ ...cell, value: ['typed', 12.5, '=A1&"x"', '', new Date(Date.UTC(2025, 4, 6))][pick(5)] }]);
      }
      // Edits of one task are one undo step.
      await Promise.resolve();
      return document.version !== before;
    };
    for (let i = 0; i < 90; i++) {
      const way = pick(10);
      if (way === 0 && at > 0) {
        for (let back = 1 + pick(at); back > 0; back--) { document.undo('One'); at--; if (back < 3) expect(stateOf(document)).toBe(states[at] as string); }
      } else if (way === 1 && at < states.length - 1) {
        for (let on = 1 + pick(states.length - 1 - at); on > 0; on--) { document.redo('One'); at++; if (on < 3) expect(stateOf(document)).toBe(states[at] as string); }
      } else {
        document.sheet('Two');
        states[at] = stateOf(document);
        if (await edit()) states.splice(++at, states.length, stateOf(document));
      }
    }
    while (at > 0) { document.undo('One'); expect(stateOf(document)).toBe(states[--at] as string); }
    expect(document.canUndo('One')).toBe(false);
    while (at < states.length - 1) { document.redo('One'); at++; }
    expect(stateOf(document)).toBe(states[at] as string);
  });

  test('redo reopens a sheet first edited after a structural change on another sheet', () => {
    const document = new XlsxWorkbookDocument(book(), { headerRow: 'none' });
    document.sheet('One');
    document.insertRows('One', 1);
    expect(document.isLoaded('Two')).toBe(false);
    document.sheet('Two');
    document.setCellValues('Two', [{ rowId: 0, columnId: 'A', value: 'changed' }]);
    document.undo('One');
    document.undo('One');
    document.redo('One');
    document.redo('One');
    expect(document.toWorkbook().getWorksheet('Two')?.getCell('A1').value).toBe('changed');
    expect(document.sheet('Two')?.rows[0]?.A).toBe('changed');
  });

  test('reopened files follow a two-sheet model through lazy edits, undo and redo', () => {
    for (const axis of ['row', 'column']) for (const first of ['One', 'Two']) {
      const second = first === 'One' ? 'Two' : 'One';
      const workbook = new Workbook();
      for (const name of [first, second]) workbook.addWorksheet(name).addRows([[1, 2], [3, 4]]);
      const doc = new XlsxWorkbookDocument(readXlsx(writeXlsx(workbook)), { headerRow: 'none' });
      doc.sheet(first);
      // A model independent of document snapshots. Only the first action
      // changes dimensions. The other sheet stays unopened until the edit.
      const check = (step: number) => {
        const file = readXlsx(writeXlsx(doc.toWorkbook()));
        const original = [[1, 2], [3, 4]];
        const shifted = axis === 'row' ? [[1, 2], [null, null], [3, 4]] : [[1, null, 2], [3, null, 4]];
        const read = (name: string) => {
          const sheet = file.getWorksheet(name)!;
          return Array.from({ length: sheet.rowCount }, (_, row) => Array.from({ length: sheet.columnCount },
            (_, col) => sheet.findCell(row + 1, col + 1)?.value ?? null));
        };
        expect(read(first)).toEqual(step >= 1 ? shifted : original);
        expect(read(second)).toEqual(step >= 2 ? [[1, 2], [3, 42]] : original);
      };
      if (axis === 'row') doc.insertRows(first, 1);
      else doc.insertColumns(first, 1);
      check(1);
      doc.setCellValues(second, [{ rowId: 1, columnId: 'B', value: 42 }]);
      check(2);
      for (const step of [1, 0]) { doc.undo(first); check(step); }
      for (const step of [1, 2]) { doc.redo(first); check(step); }
    }
  });

  test('rich text and results are as in the file again after everything is undone', () => {
    const document = new XlsxWorkbookDocument(book());
    document.sheet('One');
    document.setCellValues('One', [{ rowId: 12, columnId: 'A', value: 'plain' }]);
    for (let i = 0; i < 40; i++) document.insertRows('One', 3);
    for (let i = 0; i < 41; i++) document.undo('One');
    const sheet = document.toWorkbook().getWorksheet('One');
    expect(sheet?.getCell('A14').value).toMatchObject({ richText: [{ text: 'rich' }, { text: ' text' }] });
    expect(sheet?.getCell('C5').value).toMatchObject({ formula: 'B5*2', result: 10 });
  });

  test('more steps than the history has can be taken, and the last hundred undone', () => {
    const document = new XlsxWorkbookDocument(book());
    const rows = document.sheet('One')!.rows.length;
    for (let i = 0; i < 260; i++) { document.insertRows('One', 1); document.setCellValues('One', [{ rowId: 1, columnId: 'A', value: i }]); }
    // A step of its own for the last value.
    let undone = 0;
    while (document.canUndo('One')) { document.undo('One'); undone++; }
    expect(undone).toBe(100);
    expect(document.sheet('One')!.rows).toHaveLength(rows + 260 - 50);
    expect(document.sheet('One')!.rows[1]?.A).toBe(209);
  });

  test('sizes and frozen panes are not undone, and move with the rows and columns', async () => {
    const document = new XlsxWorkbookDocument(book(), { headerRow: 'none' });
    document.sheet('One');
    document.insertRows('One', 1, 2);
    document.setColumnWidth('One', 'B', 200);
    document.setRowHeight('One', 0, 60);
    document.setRowHeight('One', 2, 70);
    document.setRowHeight('One', 5, 80);
    document.setFreeze('One', 4, 1);
    const width = document.sheet('One')!.columnWidths.B;
    const look = () => {
      const [state, sheet] = [document.sheet('One')!, readXlsx(writeXlsx(document.toWorkbook())).getWorksheet('One')!];
      const heights = [...state.rowHeights].sort(([a], [b]) => a - b);
      // The file says the same.
      expect(heights.map(([row]) => sheet.getRow(row + 1).height)).toEqual(heights.map(([, height]) => height));
      expect(sheet.getColumn(2).width).toBe(state.columnWidths.B as number);
      expect([sheet.views[0]?.ySplit ?? 0, sheet.views[0]?.xSplit ?? 0]).toEqual([state.frozen.rows, state.frozen.columns]);
      return { width: state.columnWidths.B, heights: heights.map(([row]) => row), frozen: state.frozen };
    };
    document.undo('One');
    expect(look()).toEqual({ width, heights: [0, 3], frozen: { rows: 2, columns: 1 } });
    document.redo('One');
    expect(look()).toEqual({ width, heights: [0, 5], frozen: { rows: 4, columns: 1 } });
    // What is set between undoing and redoing stays too.
    document.undo('One');
    document.setFreeze('One', 0, 0);
    document.redo('One');
    expect(look().frozen).toEqual({ rows: 0, columns: 0 });
    document.deleteColumns('One', 0);
    document.setColumnWidth('One', 'A', 300);
    document.setFreeze('One', 0, 1);
    document.undo('One');
    expect(document.sheet('One')!.columnWidths.B).toBeGreaterThan(width as number);
    expect(look().frozen).toEqual({ rows: 0, columns: 2 });
  });
});
