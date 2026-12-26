import { describe, expect, it } from 'bun:test';
import { FormulaEngine, FormulaError } from '../../formula';
import type { IColumnDef, IValueParserParams } from '../../types/columnTypes';
import { createGridDataAccessor } from '../cellValue';
import { applyPastedValues, copyCells, formatSelectionAsTsv, formatTsvAsHtmlTable, htmlClipboardToTsv, parseHtmlClipboard, parseTsvClipboard } from '../clipboardHelpers';
import { processClientSideData } from '../clientSideData';
import { applyFillValues } from '../fillHelpers';
import { detectFillSeries } from '../fillSeries';
import { currencyParser, dateParser, emailParser, numberParser, parseValue } from '../valueParsers';
import { workerBody } from '../../workers/sortFilterWorker';
import { extractValueMatrix } from '../workerSortFilter';

type Row = Record<string, unknown>;
const column = (columnId: string, options: Partial<IColumnDef<Row>> = {}): IColumnDef<Row> => ({ columnId, name: columnId, editable: true, ...options });
const params = (newValue: unknown, oldValue: unknown = null): IValueParserParams<Row> => ({ newValue, oldValue, data: {}, column: column('a') });
const morning = new Date('2024-01-01T09:30:00Z');

/** Copies the first row and pastes it on the second, as the grid does. */
function copyRow(row: Row, columns: IColumnDef<Row>[], onto: Row = {}): Row {
  const items = [row, onto];
  const range = { startRow: 0, endRow: 0, startCol: 0, endCol: columns.length - 1 };
  const text = parseTsvClipboard(formatSelectionAsTsv(items, columns, range));
  const events = applyPastedValues(text, 1, 0, items, columns, undefined, undefined, copyCells(items, columns, range));
  return Object.fromEntries(events.map(({ columnId, newValue }) => [columnId, newValue]));
}

describe('copy and paste in the grid', () => {
  it('keeps the computed value when a formatter returns the formula itself', () => {
    const items: Row[] = [{ a: '=40+2' }, {}];
    const columns = [column('a', { clipboardFormatter: value => String(value) })];
    const range = { startRow: 0, endRow: 0, startCol: 0, endCol: 0 };
    const options = { colOffset: 0, flatColumns: columns, hasFormula: () => true, getFormula: () => '=40+2', getFormulaValue: () => 42 };
    expect(formatSelectionAsTsv(items, columns, range, options)).toBe('=40+2');
    const values = formatSelectionAsTsv(items, columns, range, { ...options, valuesOnly: true });
    expect(values).toBe('42');
    const cells = copyCells(items, columns, range, options.getFormulaValue);
    expect(applyPastedValues([[values]], 1, 0, items, columns, undefined, undefined, cells)[0]?.newValue).toBe(42);
    const separate = [column('a', { clipboardFormatter: options.getFormula })];
    expect(copyCells([{}], separate, range, options.getFormulaValue, undefined, options.getFormula)[0]?.[0]?.value).toBe(42);
  });

  it.each(['***', 'formatted'])('uses the formula replacement %s in every clipboard format', replacement => {
    const items: Row[] = [{ a: '=40+2' }, {}];
    const columns = [column('a', { clipboardFormatter: () => replacement })];
    const range = { startRow: 0, endRow: 0, startCol: 0, endCol: 0 };
    const options = { colOffset: 0, flatColumns: columns, hasFormula: () => true, getFormula: () => '=40+2', getFormulaValue: () => 42 };
    expect(formatSelectionAsTsv(items, columns, range, options)).toBe(replacement);
    const values = formatSelectionAsTsv(items, columns, range, { ...options, valuesOnly: true });
    expect(parseHtmlClipboard(formatTsvAsHtmlTable(values))).toEqual([[replacement]]);
    const cells = copyCells(items, columns, range, options.getFormulaValue);
    expect(cells).toEqual([[undefined]]);
    expect(applyPastedValues([[values]], 1, 0, items, columns, undefined, undefined, cells)[0]?.newValue).toBe(replacement);
  });

  it('pastes a date independently of the matching select option', () => {
    const option = new Date('2024-01-01T09:30:00Z');
    const columns = [column('at', { type: 'date', cellEditor: 'select', cellEditorParams: { values: [option] } })];
    const pasted = copyRow({ at: option }, columns).at as Date;
    expect(pasted).toEqual(morning);
    pasted.setUTCDate(9);
    expect(option).toEqual(morning);
  });

  it('keeps a hidden formula and its result out of text, HTML, stored cells and Paste Values', () => {
    const items: Row[] = [{ a: '=40+2' }, { a: 'keep' }];
    const columns = [column('a', { clipboardFormatter: () => '' })];
    const range = { startRow: 0, endRow: 0, startCol: 0, endCol: 0 };
    const options = { colOffset: 0, flatColumns: columns, hasFormula: () => true, getFormula: () => '=40+2', getFormulaValue: () => 42 };
    const text = formatSelectionAsTsv(items, columns, range, options);
    const values = formatSelectionAsTsv(items, columns, range, { ...options, valuesOnly: true });
    const cells = copyCells(items, columns, range, options.getFormulaValue);
    expect(parseTsvClipboard(text)).toEqual([['']]);
    expect(parseHtmlClipboard(formatTsvAsHtmlTable(values))).toEqual([['']]);
    expect(cells).toEqual([[undefined]]);
    const events = applyPastedValues(parseTsvClipboard(values), 1, 0, items, columns, undefined, undefined, cells);
    expect(events.map(event => event.newValue)).toEqual(['']);
  });

  it('snapshots dates on copy and gives each paste its own date', () => {
    const original = new Date('2024-01-01T09:30:00Z');
    const items: Row[] = [{ at: original }, {}, {}];
    const columns = [column('at', { type: 'date' })];
    const range = { startRow: 0, endRow: 0, startCol: 0, endCol: 0 };
    const cells = copyCells(items, columns, range);
    const text = parseTsvClipboard(formatSelectionAsTsv(items, columns, range));
    const paste = (row: number) => applyPastedValues(text, row, 0, items, columns, undefined, undefined, cells)[0]?.newValue as Date;
    original.setUTCDate(9);
    const first = paste(1);
    expect(first).toEqual(morning);
    first.setUTCDate(15);
    const second = paste(2);
    expect(second).toEqual(morning);
    expect(second).not.toBe(cells[0]?.[0]?.value);
    expect(original.getUTCDate()).toBe(9);
  });

  it('keeps what is stored and not what is shown', () => {
    const columns = [
      column('usd', { type: 'numeric', valueFormatter: (v) => `$${Number(v).toLocaleString('en-US')}` }),
      column('rate', { type: 'numeric', valueFormatter: (v) => Number(v).toFixed(2) }),
      column('at', { type: 'date' }), column('done', { type: 'boolean' }), column('code'), column('none', { type: 'numeric' }),
    ];
    const row = { usd: 79000, rate: 1.23456, at: morning, done: false, code: '007', none: null };
    expect(copyRow(row, columns, { usd: 5, rate: 9, at: null, done: true, code: 'x', none: 4 })).toEqual(row);
  });

  it('gives parsers the text to type, and the value itself', () => {
    const seen: unknown[] = [];
    const valueParser = ({ newValue, sourceValue }: IValueParserParams<Row>) => { seen.push([newValue, sourceValue]); return newValue; };
    copyRow({ a: 1.5, b: morning, c: null, d: 'x' }, ['a', 'b', 'c', 'd'].map((id) => column(id, { valueParser, valueFormatter: () => 'shown' })));
    expect(seen).toEqual([['1.5', 1.5], ['2024-01-01 09:30', morning], ['', null], ['x', 'x']]);
  });

  it('uses the text where the other column takes something else, or the copy hides the value', () => {
    const items: Row[] = [{ a: 0.5, b: 'secret', c: '12' }, {}];
    const from = [column('a', { type: 'numeric', valueFormatter: () => '50%' }), column('b', { clipboardFormatter: () => '***' }), column('c')];
    const range = { startRow: 0, endRow: 0, startCol: 0, endCol: 2 };
    const to = [column('x'), column('y'), column('z', { type: 'numeric' })];
    const events = applyPastedValues(parseTsvClipboard(formatSelectionAsTsv(items, from, range)), 1, 0, items, to, undefined, undefined, copyCells(items, from, range));
    expect(events.map((event) => event.newValue)).toEqual(['50%', '***', 12]);
  });

  const text = ({ newValue }: IValueParserParams<Row>) => String(newValue);
  it.each<[string, Partial<IColumnDef<Row>>, unknown, unknown]>([
    ['percent', { type: 'numeric', valueFormatter: (v) => `${Number(v) * 100}%`, valueParser: (p) => parseFloat(text(p)) / 100 }, 0.15, 0.2],
    ['cents', { type: 'numeric', valueFormatter: (v) => `$${(Number(v) / 100).toFixed(2)}`, valueParser: (p) => Math.round(parseFloat(text(p).replace(/[$,]/g, '')) * 100) }, 1599, 1],
    ['label', { valueFormatter: (v) => (v === 'o' ? 'Open' : 'Closed'), valueParser: (p) => ({ Open: 'o', Closed: 'c' })[text(p)] }, 'o', 'c'],
    ['yes or no', { valueFormatter: (v) => (v ? 'Yes' : 'No'), valueParser: (p) => text(p) === 'Yes' }, true, false],
    ['list', { valueFormatter: (v) => ((v as string[]) ?? []).join(', '), valueParser: (p) => text(p).split(',').map((s) => s.trim()) }, ['a', 'b'], ['c']],
    ['number', { type: 'numeric', valueFormatter: (v) => `${v} kg`, valueParser: (p) => Number(text(p)) }, 12.5, 1],
  ])('a parser that reads what its column shows gives the same value back, also in a fill: %s', (_, options, value, old) => {
    const columns = [column('a', options)];
    expect(copyRow({ a: value }, columns, { a: old })).toEqual({ a: value });
    const filled = applyFillValues({ startRow: 0, startCol: 0, endRow: 1, endCol: 0 }, 0, 0, [{ a: value }, { a: old }], columns, undefined, { startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
    expect(filled.map((event) => event.newValue)).toEqual([value]);
  });

  it.each<[string, Partial<IColumnDef<Row>>, unknown, unknown]>([
    ['percent', { type: 'numeric', valueFormatter: (v) => `${(Number(v) * 100).toFixed(0)}%`, valueParser: (p) => parseFloat(text(p)) / 100 }, 0.1534, 0.15],
    ['millions', { type: 'numeric', valueFormatter: (v) => `$${(Number(v) / 1e6).toFixed(1)}M`, valueParser: (p) => parseFloat(text(p).replace('$', '')) * 1e6 }, 1234567, 1200000],
    ['a parser that rounds', { type: 'numeric', valueFormatter: (v) => `${Number(v).toFixed(0)} pcs`, valueParser: (p) => Math.round(parseFloat(text(p)) * 10) / 10 }, 7.26, 7.3],
    ['capitals', { valueFormatter: (v) => `${v}!`, valueParser: (p) => text(p).toUpperCase() }, 'abc', 'ABC'],
  ])('a rounded cell gives what it shows or better, also in a fill: %s', (_, options, value, expected) => {
    const columns = [column('a', options)];
    expect(copyRow({ a: value }, columns, { a: null })).toEqual({ a: expected });
    const filled = applyFillValues({ startRow: 0, startCol: 0, endRow: 1, endCol: 0 }, 0, 0, [{ a: value }, { a: null }], columns, undefined, { startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
    expect(filled.map((event) => event.newValue)).toEqual([expected]);
  });

  it('dates come back from the clipboard of another page, whatever their format', () => {
    const items: Row[] = [{ at: '2024-03-04' }, { at: '2024-12-31' }, { at: null }, { at: null }];
    const range = { startRow: 0, endRow: 1, startCol: 0, endCol: 0 };
    for (const dateFormat of [undefined, 'DD/MM/YYYY', 'DD.MM.YYYY', 'DD-MM-YYYY', 'MM/DD/YYYY', 'MM-DD-YYYY', 'YYYY/MM/DD', 'YYYY.MM.DD']) {
      const columns = [column('at', { type: 'date', dateFormat })];
      const pasted = applyPastedValues(parseTsvClipboard(formatSelectionAsTsv(items, columns, range)), 2, 0, items, columns);
      expect([dateFormat, ...pasted.map((event) => event.newValue)]).toEqual([dateFormat, '2024-03-04', '2024-12-31']);
    }
    const typed = (newValue: string) => dateParser({ ...params(newValue), column: column('at', { dateFormat: 'DD/MM/YYYY' }) });
    expect(['4/3/2024', '4.3.24', '2024-03-04', '4-Mar-2024', '2024/3/4'].map(typed)).toEqual(Array(5).fill('2024-03-04'));
    expect(['31/12/2024 14:30', '12/31/2024', '30/2/2024'].map(typed)).toEqual(['2024-12-31', undefined, undefined]);
  });

  it('copies a date as the grid shows it', () => {
    const range = { startRow: 0, endRow: 0, startCol: 0, endCol: 0 };
    expect(formatSelectionAsTsv([{ at: '2024-03-04' }], [column('at', { type: 'date' })], range)).not.toContain('T00:00');
    expect(formatSelectionAsTsv([{ at: new Date(Date.UTC(2024, 2, 4)) }], [column('at', { type: 'date' })], range)).toBe('2024-03-04');
  });

  it('keeps blank rows at the end', () => {
    const items = [{ a: '1' }, { a: '2' }, { a: null }];
    const copy = (startRow: number, endRow: number) => formatSelectionAsTsv(items, [column('a')], { startRow, endRow, startCol: 0, endCol: 0 });
    expect(parseTsvClipboard(copy(0, 2))).toEqual([['1'], ['2'], ['']]);
    expect(parseTsvClipboard(copy(2, 2))).toEqual([['']]);
    expect(copy(0, 1)).toBe('1\r\n2');
    expect(parseHtmlClipboard(formatTsvAsHtmlTable(copy(0, 2)))).toEqual([['1'], ['2'], ['']]);
  });
});

describe('pasted HTML', () => {
  it('has line breaks, merged cells and tables inside cells', () => {
    expect(parseHtmlClipboard('<table><tr><td>c<br style="mso-data-placement:same-cell;">d</td></tr></table>')).toEqual([['c\nd']]);
    expect(parseHtmlClipboard('<table><tr><td rowspan=2>a</td><td>b</td></tr><tr><td>c</td></tr><tr><td colspan="2" rowspan="2">d</td><td>e</td></tr><tr><td>f</td></tr></table>'))
      .toEqual([['a', 'b'], ['', 'c'], ['d', '', 'e'], ['', '', 'f']]);
    expect(parseHtmlClipboard('<table><tr><td>a<table><tr><td>in</td><td>side</td></tr></table></td><td>b</td></tr><tr><td>c</td></tr></table><table><tr><td>no</td></tr></table>'))
      .toEqual([['a in side', 'b'], ['c']]);
  });

  it('may leave out end tags, and has text that looks like tags', () => {
    expect(parseHtmlClipboard('<table><tr><td>a<td title="x > y">b &lt;b&gt;<tr><th>1 < 2')).toEqual([['a', 'b <b>'], ['1 < 2']]);
    expect(parseHtmlClipboard('<style>td{}</style><!-- <table> --><p>just</p><p>text</p>')).toEqual([['just\ntext']]);
    expect(parseHtmlClipboard('<!DOCTYPE html><html><head><title>t</title></head><body><!--StartFragment--><b>x</b>&nbsp;&#65;<!--EndFragment--></body></html>')).toEqual([['x A']]);
    expect(htmlClipboardToTsv('<table><tr><td>1</td></tr><tr><td></td></tr></table>')).toBe('1\r\n\r\n');
  });

  it('is read in one go, whatever it is', () => {
    const start = performance.now();
    for (const text of ['<!--', '<table', '<table>', '<td>', '<style>', '<br', '< ', '<td title="', '&#', ' ', '<table><tr><td>']) parseHtmlClipboard(text.repeat(40_000));
    expect(emailParser(params('a@.'.repeat(1) + 'a.'.repeat(40_000) + '@'))).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('typed values', () => {
  it('are numbers in the ways people write them', () => {
    const number = (text: string) => numberParser(params(text));
    expect(['$79,000', '€5', '5 €', '-$5', '$-5', '($5.00)', '(5)', '15%', '1 234 567', '.5', '1e3', ' 7 ', '-1,234.5'].map(number))
      .toEqual([79000, 5, 5, -5, -5, -5, -5, 0.15, 1234567, 0.5, 1000, 7, -1234.5]);
    expect(['$', '1.234,56', '$1,2,3', '1,5', '--5', '(-5)', '$5€', '5 5', 'x', '%', '1e999', '0x10'].map(number)).toEqual(Array(12).fill(undefined));
    expect([currencyParser(params('$1,234.50')), currencyParser(params('$')), currencyParser(params('1.234,56')), currencyParser(params('5%')), currencyParser(params(''))]).toEqual([1234.5, undefined, undefined, undefined, null]);
  });

  it('are dates only when they are', () => {
    const date = (text: unknown, old?: unknown) => dateParser(params(text, old));
    expect(['Item 5', '5', '5%', '-5', '12.5', '2/30/2024', 'Room 101', '45000', '2024-02-30', '2024-13-01', 'may'].map((text) => date(text))).toEqual(Array(11).fill(undefined));
    expect(['2024-03-15', '3/15/2024', '15-Mar-2024', 'Mar 15, 2024', 'March 15, 2024', '3/15/24', '2024/3/15', '2024-03-15T10:00:00Z', 'Fri, 15 Mar 2024 10:00:00 GMT', 'Fri Mar 15 2024', '3/15/2024 10:30 PM'].map((text) => date(text)))
      .toEqual(Array(11).fill('2024-03-15'));
    expect([date('1/1/1900'), date('2/28/1900'), date('3/1/1900'), date('1850-06-01')]).toEqual(['1900-01-01', '1900-02-28', '1900-03-01', '1850-06-01']);
  });

  it('are dates of the kind the cell has', () => {
    const date = (text: unknown, old: unknown) => dateParser(params(text, old));
    expect(date('2024-02-20', morning)).toEqual(new Date('2024-02-20'));
    expect(date('2/20/2024 14:15', morning)).toEqual(new Date('2024-02-20T14:15:00Z'));
    expect(date('2024-02-20', morning.getTime())).toBe(Date.UTC(2024, 1, 20));
    expect(date('2024-02-20', '2024-01-01')).toBe('2024-02-20');
    expect(date('2/20/2024 14:15', '2024-01-01T00:00:00Z')).toBe('2024-02-20T14:15:00.000Z');
    expect(date(morning, '2024-01-01')).toBe('2024-01-01');
    expect(date(morning, null)).toBe(morning);
  });
});

describe('dates in formulas', () => {
  it('are the same whether rows have dates, text or timestamps', () => {
    for (const as of [(d: Date) => d, (d: Date) => d.toISOString().slice(0, 10), (d: Date) => d.toISOString(), (d: Date) => d.getTime()]) {
      const items = ['2024-01-15', '2024-02-20'].map((day, i) => ({ at: as(new Date(day)), n: 50 * i }));
      const accessor = createGridDataAccessor(items as Row[], [column('at', { type: 'date' }), column('n', { type: 'numeric' }), column('x')]);
      const engine = new FormulaEngine();
      const results = ['=A2-A1', '=MAX(A1:A2)*1', '=SUMIFS(B1:B2,A1:A2,">="&DATE(2024,2,1))', '=A2>DATE(2030,1,1)', '=COUNT(A1:A2)', '=VLOOKUP(DATE(2024,2,20),A1:B2,2,FALSE)'].map((formula, i) => {
        engine.setFormula(2, i, formula, accessor);
        const value = engine.getValue(2, i);
        return value instanceof FormulaError ? value.type : value;
      });
      expect(results).toEqual([36, 45342, 50, false, 2, 50]);
    }
  });
});

describe('fills', () => {
  const fill = (options?: { series: boolean }) => {
    const items: Row[] = [{ a: morning }, { a: null }, { a: new Date('2023-05-05') }];
    const range = { startRow: 0, endRow: 2, startCol: 0, endCol: 0 };
    return applyFillValues(range, 0, 0, items, [column('a', { type: 'date' })], undefined, { ...range, endRow: 0 }, options).map((event) => event.newValue);
  };
  it('keep dates as dates, with their time', () => {
    expect(fill()).toEqual([morning, morning]);
    expect(fill({ series: true })).toEqual([new Date('2024-01-02T09:30:00Z'), new Date('2024-01-03T09:30:00Z')]);
  });

  it('keep the zeros and all digits of codes', () => {
    const next = (values: unknown[], alternate = false) => { const series = detectFillSeries(values, { alternate }); return series && [0, 1, 2].map((k) => series.valueAt(values.length + k)); };
    expect(next(['001', '002'])).toEqual(['003', '004', '005']);
    expect(next(['1234567890123456', '1234567890123457'])).toEqual(['1234567890123458', '1234567890123459', '1234567890123460']);
    expect(next(['007'])).toBeNull();
    expect(next(['007'], true)).toEqual(['008', '009', '010']);
    expect(next(['1', '2'])).toEqual(['3', '4', '5']);
    expect(next(['Item 1'])).toEqual(['Item 2', 'Item 3', 'Item 4']);
    expect(next(['Item 9', 'Item 10'])).toEqual(['Item 11', 'Item 12', 'Item 13']);
  });
});

describe('sorting and filtering here and in the worker', () => {
  const run = async (rows: Row[], type: IColumnDef['type'], request: Record<string, unknown>) => {
    const columns = [column('a', { type })];
    const context = { onmessage: undefined as ((event: unknown) => void) | undefined, postMessage: (response: { indices: number[] }) => { indices = response.indices; } };
    let indices: number[] = [];
    const before = (globalThis as { self?: unknown }).self;
    (globalThis as { self?: unknown }).self = context;
    try { workerBody(); } finally { (globalThis as { self?: unknown }).self = before; }
    const isText = 'filters' in request && (request.filters as Record<string, { value: { kind: string } }>)[0]?.value.kind !== 'date';
    context.onmessage?.({ data: { type: 'sort-filter', requestId: 1, columnMeta: [{ type, index: 0 }], filters: {}, values: extractValueMatrix(rows, columns, undefined, new Set(isText ? [0] : [])), ...request } });
    return indices;
  };

  it('puts text with numbers in the order of the numbers', async () => {
    const rows = ['-2', '-10', '1.5', '', '1.25', 3, null, '1,000'].map((a) => ({ a }));
    const sorted = processClientSideData(rows, [column('a', { type: 'numeric' })], {}, 'a', 'asc').map((row) => row.a);
    expect(sorted).toEqual(['', null, '-10', '-2', '1.25', '1.5', 3, '1,000']);
    const indices = await run(rows, 'numeric', { sort: { columnIndex: 0, direction: 'asc' } });
    expect(indices.map((i) => rows[i]?.a)).toEqual(sorted as unknown[]);
  });

  it('agrees on empty lists, invalid dates, big integers and dates', async () => {
    const values: unknown[] = [[], new Date(Number.NaN), 10n, new Date('2024-01-01'), 2, null, 'x', ''];
    const conditions = [
      ...['text', 'number', 'date'].flatMap((kind) => ['blank', 'notBlank'].map((operator) => ({ kind, conditions: [{ operator }] }))),
      { kind: 'number', conditions: [{ operator: 'greaterThan', value: 1 }] }, { kind: 'text', conditions: [{ operator: 'contains', value: '2' }] },
    ];
    for (const type of ['text', 'numeric', 'date'] as const) for (const condition of conditions) for (const value of values) {
      const rows = [{ a: value }, { a: 2 }];
      const here = processClientSideData(rows, [column('a', { type, filterable: { type: 'text' } })], { a: { type: 'condition', value: condition } } as never).map((row) => rows.indexOf(row as never));
      expect([type, condition, value, await run(rows, type, { filters: { 0: { type: 'condition', value: condition } } })]).toEqual([type, condition, value, here]);
    }
  });
});

it('leaves values of select columns to their options', () => {
  const select = column('a', { cellEditor: 'select', cellEditorParams: { values: ['Low', 'High'] } });
  expect(parseValue('high', '', {}, select)).toEqual({ valid: true, value: 'High' });
  expect(copyRow({ a: 'High' }, [select], { a: 'Low' })).toEqual({ a: 'High' });
});
