// CSV as people have it: with commas, semicolons or tabs, quotes around line
// breaks, and in whatever encoding their Excel saved it.

import { displayText } from './cells';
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

function* csvRows(text: string, { delimiter, quote = '"' }: ParseCsvOptions = {}): Iterable<string[]> {
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  pos += NAMED_DELIMITER.exec(text.slice(pos, pos + 8))?.[0].length ?? 0;
  const split = delimiter ?? delimiterOf(text, quote);
  if (!split || split === quote) throw new Error('A CSV delimiter must be a character other than the quote');

  let row: string[] = [];
  const { length } = text;
  /** The next place one of these is at, looked up again only once it has been passed. */
  const finder = (wanted: string) => {
    let at = -2;
    return () => { if (at !== -1 && at < pos) at = text.indexOf(wanted, pos); return at < 0 ? length : at; };
  };
  const [nextSplit, nextLf, nextCr] = [finder(split), finder('\n'), finder('\r')];
  while (pos < length) {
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
    const counts = texts.map((line) => line.split(candidate).length - 1);
    const [usual = 0] = counts;
    return usual ? counts.filter((count) => count === usual).length / counts.length + usual / 1000 : 0;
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
  let [rowCount, columnCount, cells, cut] = [0, 0, 0, false];
  for (const fields of csvRows(text, { ...format, delimiter })) {
    const row = rowCount++;
    if (row % 256 === 0) yield;
    if (fields.length > columnCount) columnCount = fields.length;
    const wanted = row < maxRows && cells < maxCells ? Math.min(fields.length, maxColumns, maxCells) : 0;
    if (wanted < fields.length) cut = true;
    cells += wanted;
    for (let column = 0; column < wanted; column++) {
      const field = fields[column] as string;
      const { value, numFmt }: { value: CellInput | undefined; numFmt?: string } = map ? { value: map(field, column, row) } : csvValue(field, dateOrder, delimiter !== ';');
      if (value === null || value === undefined || value === '') continue;
      const cell = sheet.getCell(row + 1, column + 1);
      cell.value = value;
      if (numFmt) cell.numFmt = numFmt;
    }
  }
  if (cut) sheet.fullSize = { rowCount, columnCount };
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
    // Codes such as 00123 and numbers with more digits than Excel has would not survive as numbers.
    const digits = trimmed.replace(/e.*$/i, '').replace(/\D/g, '').replace(/^0+/, '');
    const number = Number(trimmed);
    // 12e456 is more likely a code than a number, and too large or too small for one.
    const isOutOfReach = !Number.isFinite(number) || (number === 0 && digits !== '');
    return { value: /^[+-]?0\d/.test(trimmed) || digits.length > 15 || isOutOfReach ? text : number };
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
  const sheet = from instanceof Workbook ? options.sheet === undefined ? from.worksheets[0] : from.getWorksheet(options.sheet) : from;
  if (!sheet) throw new Error(`No worksheet ${options.sheet ?? 1}`);
  const special = new RegExp(`["\\r\\n]|${delimiter.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}|^\\s|\\s$`);
  const write = (value: unknown) => {
    const guard = preventFormulaInjection && typeof value === 'string' && /^[=+\-@\t\r]/.test(value) && !NUMBER.test(value);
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
      fields.push(write(map ? map(cell.value, column, number) : formatted && !isUnsolved(cell.value) ? cell.text : plainValue(cell.value)));
    });
    lines.push(fields.join(delimiter));
  });
  return `${bom ? '\ufeff' : ''}${lines.map((line) => line + newline).join('')}`;
}

/** A formula whose result isn't known. */
const isUnsolved = (value: CellValue) => value !== null && typeof value === 'object' && 'formula' in value && (value.result ?? null) === null;

function plainValue(value: CellValue): unknown {
  if (value === null || typeof value !== 'object') return value === true ? 'TRUE' : value === false ? 'FALSE' : value;
  if (value instanceof Date) return isoDate(value);
  if ('error' in value) return value.error;
  if ('richText' in value) return displayText(value, undefined);
  // Better the formula than nothing.
  if ('formula' in value && isUnsolved(value)) return `=${value.formula}`;
  return 'result' in value ? plainValue(value.result as CellValue) : null;
}

/** `2024-03-04` for a day, with the time when there is one. */
function isoDate(date: Date): string {
  const text = date.toISOString();
  return text.endsWith('T00:00:00.000Z') ? text.slice(0, 10) : text.replace('.000Z', 'Z');
}
