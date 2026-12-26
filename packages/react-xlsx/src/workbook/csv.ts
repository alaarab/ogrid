// CSV as people have it: with commas, semicolons or tabs, quotes around line
// breaks, and in whatever encoding their Excel saved it.

import { dateToSerial } from '@alaarab/ogrid-core/number-format';
import { encodeAddress, MAX_COLUMN, MAX_ROW } from './address';
import { Cell, displayText, Row } from './cells';
import { placeKey } from './references';
import { isFormula } from './formulaSyntax';
import { runThrough, type Steps } from './steps';
import { ERROR_CODES, type CellErrorValue, type CellInput, type CellValue } from './types';
import { readTypedText, type DateOrder } from './typedText';
import { Workbook } from './workbook';
import type { Worksheet } from './worksheet';

export interface ParseCsvOptions {
  /** Found out from the text when left out. */
  delimiter?: string;
  /** Default `"`. An empty string turns quoting off. */
  quote?: string;
}

/** Split CSV text into rows of fields. */
export function parseCsv(text: string, options?: ParseCsvOptions): string[][] {
  return [...csvRows(text, options)];
}

const ROW_BLOCK = 256;
function* csvRows(text: string, { delimiter, quote = '"' }: ParseCsvOptions = {}, offsets?: number[], start?: number): Generator<string[]> {
  let pos = start ?? (text.charCodeAt(0) === 0xfeff ? 1 : 0);
  if (start === undefined) pos += NAMED_DELIMITER.exec(text.slice(pos, pos + 8))?.[0].length ?? 0;
  const split = delimiter ?? delimiterOf(text, quote);
  if (!split || split === quote) throw new Error('A CSV delimiter must be a character other than the quote');

  let row: string[] = [], index = 0;
  const { length } = text;
  /** The next place one of these is at, looked up again only once it has been passed. */
  const finder = (wanted: string) => {
    let at = -2;
    return () => { if (at !== -1 && at < pos) at = text.indexOf(wanted, pos); return at < 0 ? length : at; };
  };
  const [nextSplit, nextLf, nextCr] = [finder(split), finder('\n'), finder('\r')];
  while (pos < length) {
    if (offsets && !row.length && index++ % ROW_BLOCK === 0) offsets.push(pos);
    let field = '';
    if (quote && text.startsWith(quote, pos)) {
      pos += quote.length;
      for (;;) {
        const end = text.indexOf(quote, pos);
        // An unclosed quote takes the rest of the text, as in Excel.
        field += text.slice(pos, end < 0 ? length : end);
        pos = end < 0 ? length : end + quote.length;
        if (end < 0 || !text.startsWith(quote, pos)) break;
        field += quote;
        pos += quote.length;
      }
    }
    // Text after a closing quote isn't valid, but belongs to the field.
    const end = Math.min(nextSplit(), nextLf(), nextCr());
    row.push(field + text.slice(pos, end));
    pos = end;
    if (pos < length && text.startsWith(split, pos)) {
      pos += split.length;
      if (pos < length) continue;
      row.push('');
    } else if (text.startsWith('\r\n', pos)) pos += 2;
    else pos++;
    yield row;
    row = [];
  }
}

/** Excel's own way to name the delimiter: a first line that says "sep=;". */
const NAMED_DELIMITER = /^sep=(.)\r?\n/i;

const delimiterOf = (text: string, quote = '"') => NAMED_DELIMITER.exec(text.slice(0, 9).replace(/^\ufeff/, ''))?.[1] ?? detectDelimiter(text.slice(0, 65536).replace(/^\ufeff/, ''), quote);

/** The candidate that splits the first lines most evenly. */
function detectDelimiter(sample: string, quote: string): string {
  const lines = (quote ? sample.split(quote).filter((_, i) => i % 2 === 0).join('') : sample).split(/\r\n?|\n/).filter(Boolean).slice(0, 20);
  /** The share of lines with as many as the first; more of them decide between equals. */
  const score = (candidate: string, texts: readonly string[]) => {
    const all = texts.map((line) => line.split(candidate).length - 1);
    // A title can come first. Then nearly all other lines have to agree, or it is just text with a few of them in it.
    const titles = all.findIndex(Boolean);
    const counts = all.slice(Math.max(titles, 0));
    const [usual = 0] = counts;
    const share = counts.filter((count) => count === usual).length / counts.length;
    return usual && (!titles || (counts.length > 1 && share > 0.8)) ? share + usual / 1000 : 0;
  };
  const [best = ';'] = [';', '\t', '|'].sort((a, b) => score(b, lines) - score(a, lines));
  const rival = score(best, lines);
  // Where numbers are written 1,5 the comma can't be what separates them, if something else could be.
  const commas = score(',', rival > 1 ? lines.map((line) => line.replace(/\d,(?=\d)/g, '')) : lines);
  return rival > commas ? best : ',';
}

export interface ReadCsvOptions extends ParseCsvOptions {
  /** Default `Sheet1`. */
  sheetName?: string;
  /** Add the sheet to this workbook instead of a new one. */
  workbook?: Workbook;
  /** How to read dates such as 3/4/2024. Without it they stay text, unlike 2024-03-04 and 4-Mar-2024. */
  dateOrder?: DateOrder;
  /** Turn a field into a value yourself. `column` and `row` start at 0. */
  map?: (text: string, column: number, row: number) => CellInput;
  /** Leave out what is beyond these. The sheet's `fullSize` then says how large the file is. */
  maxRows?: number;
  maxColumns?: number;
  /** Stop after about this many cells, at the end of a row. */
  maxCells?: number;
}

/** Read CSV text or a CSV file's bytes as a workbook with one sheet. */
export function readCsv(data: string | ArrayBuffer | Uint8Array, options?: ReadCsvOptions): Workbook {
  return runThrough(readingCsv(data, options));
}

export function* readingCsv(data: string | ArrayBuffer | Uint8Array, options: ReadCsvOptions = {}): Steps<Workbook> {
  const { workbook = new Workbook(), sheetName, dateOrder, map, maxRows = Number.POSITIVE_INFINITY, maxColumns = Number.POSITIVE_INFINITY, maxCells = Number.POSITIVE_INFINITY, ...format } = options;
  const sheet = workbook.addWorksheet(sheetName);
  const text = typeof data === 'string' ? data : decodeCsv(data);
  const delimiter = format.delimiter ?? delimiterOf(text, format.quote);
  const optionsForRows = { ...format, delimiter };
  // Remember custom mappings requested by formulas. Export alone needn't cache the entire file.
  const mapped = new Map<number, CellInput>();
  const fieldValue = (field: string, column: number, row: number, remember = false): { value: CellInput; numFmt?: string } => {
    if (!map) return csvValue(field, dateOrder, delimiter !== ';');
    const key = placeKey(row, column);
    if (mapped.has(key)) return { value: mapped.get(key) };
    const value = map(field, column, row);
    if (remember) mapped.set(key, value);
    return { value };
  };
  const readField = (target: Worksheet, field: string, column: number, row: number) => {
    const { value, numFmt } = fieldValue(field, column, row);
    if (value === null || value === undefined || value === '') return;
    const cell = target.getCell(row + 1, column + 1);
    cell.setCachedValue(value);
    if (numFmt) cell.numFmt = numFmt;
  };
  const width = (row: number, cells: number, count: number) =>
    row < maxRows && cells < maxCells ? Math.min(count, maxColumns, maxCells) : 0;
  const offsets: number[] = [];
  let [rowCount, columnCount, cells, cut] = [0, 0, 0, false];
  let loadedRows = 0;
  for (const fields of csvRows(text, optionsForRows, offsets)) {
    const row = rowCount++;
    if (row % ROW_BLOCK === 0) yield;
    if (fields.length > columnCount) columnCount = fields.length;
    const wanted = width(row, cells, fields.length);
    if (wanted > 0) loadedRows = row + 1;
    if (wanted < fields.length) cut = true;
    cells += wanted;
    for (let column = 0; column < wanted; column++) readField(sheet, fields[column] as string, column, row);
  }
  if (cut) {
    sheet.fullSize = { rowCount, columnCount };
    // Keep just one parsed row. A backward or distant lookup starts at the nearest block.
    let reader: Generator<string[]> | undefined;
    let current = -1;
    let fields: string[] = [];
    const scratch = sheet.twin();
    sheet.csvCell = (row, column) => {
      if (row < 0 || column < 0 || row >= rowCount || column >= columnCount) return;
      if (row < loadedRows && column < Math.min(maxColumns, maxCells)) return;
      const block = Math.floor(row / ROW_BLOCK);
      if (!reader || row < current || row - current > ROW_BLOCK) {
        reader = csvRows(text, optionsForRows, undefined, offsets[block]);
        current = block * ROW_BLOCK - 1;
      }
      for (; current < row; current++) fields = reader.next().value ?? [];
      const field = fields[column];
      if (field === undefined) return;
      const { value } = fieldValue(field, column, row, true);
      if (value == null || value === '') return null;
      if (typeof value !== 'object' && (typeof value !== 'number' || Number.isFinite(value))) return value;
      // Use the regular cell conversions without adding rows to the preview.
      const cell = new Cell(new Row(scratch, row + 1), column + 1);
      cell.value = typeof value === 'object' && 'hyperlink' in value ? value.text : value;
      return cell.stored;
    };
    sheet.restoreCsv = copy => {
      if (rowCount > MAX_ROW || columnCount > MAX_COLUMN) throw new Error('CSV data exceeds the Excel worksheet size');
      let row = 0, loaded = 0;
      for (const fields of csvRows(text, optionsForRows)) {
        const wanted = width(row, loaded, fields.length);
        loaded += wanted;
        for (let column = Math.max(0, Math.ceil(wanted)); column < fields.length; column++) {
          if (!copy.csvEdits?.has(encodeAddress(row + 1, column + 1))) readField(copy, fields[column] as string, column, row);
        }
        row++;
      }
    };
  }
  return workbook;
}

function decodeCsv(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // What Excel's plain "CSV" type writes in most of the world.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,3})?$/i;
/** A moment, with or without a time zone. */
const TIMESTAMP = /^(\d{4}-\d\d?-\d\d?)[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d\d:?\d\d)?$/;
const FIRST_DATE = Date.UTC(1900, 0, 1);

/** `commas` says whether 1,234 is a number here, or 1.234 written in German. */
function csvValue(text: string, order: DateOrder | undefined, commas: boolean): { value: CellInput; numFmt?: string } {
  const trimmed = text.trim();
  if (NUMBER.test(trimmed)) {
    // Codes such as 00123 and whole numbers with more digits than Excel has would not survive as numbers.
    const digits = trimmed.replace(/e.*$/i, '').replace(/\D/g, '').replace(/^0+/, '');
    const number = Number(trimmed);
    // 12e456 is more likely a code than a number, and too large or too small for one.
    const isOutOfReach = !Number.isFinite(number) || (number === 0 && digits !== '');
    return { value: /^[+-]?0\d/.test(trimmed) || (digits.length > 15 && /^[+-]?\d+$/.test(trimmed)) || isOutOfReach ? text : number };
  }
  if (trimmed.startsWith('=') && isFormula(trimmed.slice(1))) return { value: { formula: trimmed.slice(1) } };
  if (ERROR_CODES.has(trimmed)) return { value: { error: trimmed as CellErrorValue['error'] } };
  if (TIMESTAMP.test(trimmed)) return { value: momentOf(trimmed) ?? text };
  if (trimmed.startsWith("'") || (!commas && trimmed.includes(','))) return { value: text };
  const typed = readTypedText(text, order);
  // MAR-10 is as likely a name. A plain date gets the format that dates have anyway.
  if (typed.numFmt === 'mmm-yy') return { value: text };
  return typed.numFmt === 'yyyy-mm-dd' || typed.numFmt === 'mm-dd-yy' ? { value: typed.value } : typed;
}

function momentOf(text: string): Date | undefined {
  const [, day = '', hour, minute, second = 0, part = '', zoneText = ''] = TIMESTAMP.exec(text) ?? [];
  const { value: date } = readTypedText(day);
  if (!(date instanceof Date) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return undefined;
  const zone = /^([+-])(\d\d):?(\d\d)$/.exec(zoneText);
  const offset = zone ? (zone[1] === '-' ? 1 : -1) * (Number(zone[2]) * 60 + Number(zone[3])) : 0;
  const time = date.getTime() + ((Number(hour) * 60 + Number(minute) + offset) * 60 + Number(second)) * 1000 + Number(part.padEnd(3, '0'));
  // Excel has no earlier dates.
  return time < FIRST_DATE ? undefined : new Date(time);
}

export interface WriteCsvOptions {
  /** Name or id of the sheet to write. The first one when left out. */
  sheet?: string | number;
  /** Default `,`. */
  delimiter?: string;
  /** Default `\r\n`, as the standard says and Excel does. */
  newline?: string;
  /** Start with a byte order mark, without which Excel misreads letters such as é. Default false. */
  bom?: boolean;
  /** Write values the way cells show them, with currency signs and date formats. Default false, which writes plain numbers and ISO dates. */
  formatted?: boolean;
  /** Leave out rows without values. Default false. */
  skipEmptyRows?: boolean;
  /** Put `'` before text a spreadsheet would run as a formula. Default true. */
  preventFormulaInjection?: boolean;
  /** Turn a cell's value into what to write yourself. `column` and `row` start at 1, as in the sheet. */
  map?: (value: CellValue, column: number, row: number) => string | number | boolean | null | undefined;
}

/** Write a sheet as CSV. */
export function writeCsv(from: Workbook | Worksheet, options: WriteCsvOptions = {}): string {
  const { delimiter = ',', newline = '\r\n', bom = false, formatted = false, skipEmptyRows = false, preventFormulaInjection = true, map } = options;
  const selected = from instanceof Workbook ? options.sheet === undefined ? from.worksheets[0] : from.getWorksheet(options.sheet) : from;
  if (!selected) throw new Error(`No worksheet ${options.sheet ?? 1}`);
  const sheet = selected.restoreCsv ? selected.twin() : selected;
  if (selected.restoreCsv) {
    sheet.openAs(selected);
    sheet.csvEdits = selected.csvEdits;
    selected.restoreCsv(sheet);
  }
  const special = new RegExp(`["\\r\\n]|${delimiter.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}|^\\s|\\s$`);
  const write = (value: unknown, isText = true) => {
    const guard = preventFormulaInjection && isText && typeof value === 'string' && /^[=+\-@\t\r]/.test(value) && !NUMBER.test(value);
    const text = `${guard ? "'" : ''}${value ?? ''}`;
    return special.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines: string[] = [];
  let next = 1;
  sheet.eachRow((row, number) => {
    if (!skipEmptyRows) for (; next < number; next++) lines.push('');
    next = number + 1;
    const fields: string[] = [];
    row.eachCell((cell, column) => {
      while (fields.length < column - 1) fields.push('');
      // The cells that a merged block covers have nothing of their own.
      const value = cell.master === cell ? cell.value : null;
      if (map) fields.push(write(map(value, column, number)));
      else if (!formatted || value === null || isUnsolved(value)) fields.push(write(plainValue(value, cell.numFmt, sheet.workbook.properties.date1904)));
      else fields.push(write(cell.text, isText(value)));
    });
    lines.push(fields.join(delimiter));
  });
  return `${bom ? '\ufeff' : ''}${lines.map((line) => line + newline).join('')}`;
}

/** A formula whose result isn't known. */
const isUnsolved = (value: CellValue) => value !== null && typeof value === 'object' && 'formula' in value && (value.result ?? null) === null;

/** Whether a cell holds text, or a formula whose result is. */
const isText = (value: CellValue | undefined): boolean => typeof value === 'string'
  || (typeof value === 'object' && value !== null && ('richText' in value || ('result' in value && isText(value.result as CellValue))));

function plainValue(value: CellValue, numFmt = '', date1904 = false): unknown {
  if (value === null || typeof value !== 'object') return value === true ? 'TRUE' : value === false ? 'FALSE' : value;
  if (value instanceof Date) return dateText(value, numFmt, date1904);
  if ('error' in value) return value.error;
  if ('richText' in value) return displayText(value, undefined);
  // Better the formula than nothing.
  if ('formula' in value && isUnsolved(value)) return `=${value.formula}`;
  return 'result' in value ? plainValue(value.result as CellValue, numFmt, date1904) : null;
}

/** `2024-03-04` for a day, with the time when there is one. `09:30:00` for a time of no day, and `30:15:00` for hours that are counted. */
function dateText(date: Date, numFmt: string, date1904: boolean): string {
  const text = date.toISOString();
  const code = numFmt.replace(/"[^"]*"|\\./g, '');
  const days = dateToSerial(date, date1904);
  if (days >= 0 && (/\[[hms]+\]/i.test(code) || (days < 1 && !/[yd]/i.test(code)))) {
    const seconds = Math.round(days * 86_400);
    const two = (part: number) => String(part).padStart(2, '0');
    return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
  }
  return text.endsWith('T00:00:00.000Z') ? text.slice(0, 10) : text.replace('.000Z', 'Z');
}
