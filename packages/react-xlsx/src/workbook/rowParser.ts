// The part of a sheet that matters for speed: `<sheetData>`, which can hold
// millions of cells. It is read by position rather than token by token, and
// takes the text in pieces, so a sheet never has to be one string.

import { MAX_COLUMN, MAX_ROW } from './address';
import { decodeXml, readAttributes, XmlScanner, OPEN, textOf, type XmlElement } from './xml';

export interface FormulaSource { text: string; attrs: Record<string, string> | undefined }

export interface RowHandler {
  /** A row starts. Return false to skip its cells. */
  row(index: number, attrs: Record<string, string>): boolean | undefined;
  /**
   * @param type The cell's `t`: `n`, `s`, `b`, `str`, `inlineStr`, `e` or `d`.
   * @param value Text of `<v>`, still as the file has it apart from XML escapes.
   * @param inline The `<is>` element, for text stored in the cell.
   * @param extra Attributes that tie the cell to the workbook's metadata.
   */
  cell(row: number, column: number, style: number, type: string, value: string | undefined, formula: FormulaSource | undefined, inline: XmlElement | undefined, extra: Record<string, string> | undefined): void;
}

const GT = 62;
const SLASH = 47;
const QUOTE = 34;
const APOSTROPHE = 39;
const COLON = 58;
const BANG = 33;
const QUESTION = 63;
const isNameEnd = (code: number) => code === 32 || code === GT || code === SLASH || code === 10 || code === 13 || code === 9;

export class RowParser {
  private row = 0;

  constructor(private readonly handler: RowHandler) {}

  /** Read the complete rows in `xml` between two positions. */
  parse(xml: string, from: number, to: number): void {
    let pos = from;
    for (;;) {
      const at = xml.indexOf('<', pos);
      if (at < 0 || at >= to) return;
      const first = xml.charCodeAt(at + 1);
      if (first === SLASH) { pos = at + 2; continue; }
      if (first === BANG || first === QUESTION) { pos = afterRemark(xml, at); continue; }
      const name = nameEnd(xml, at + 1);
      const close = tagEnd(xml, name);
      if (xml.charCodeAt(name - 1) !== 119 /* w */) { pos = close + 1; continue; }
      const empty = xml.charCodeAt(close - 1) === SLASH;
      const attrs = readAttributes(xml, name, empty ? close - 1 : close);
      const index = attrs.r === undefined ? rowOfFirstCell(xml, close + 1) ?? this.row + 1 : Number(attrs.r);
      if (!Number.isInteger(index) || index < 1 || index > MAX_ROW) throw new Error('XLSX row exceeds Excel limits');
      this.row = index;
      const wanted = this.handler.row(index, attrs);
      if (empty) pos = close + 1;
      else if (wanted === false) pos = endOf(xml, `</${xml.slice(at + 1, name)}`, close);
      else pos = this.cells(xml, close + 1, index);
    }
  }

  /** Read cells up to the end of the row and return where that is. */
  private cells(xml: string, from: number, row: number): number {
    const { handler } = this;
    let pos = from;
    let column = 0;
    for (;;) {
      const at = xml.indexOf('<', pos);
      if (at < 0) throw new Error('Unexpected end of XML');
      const first = xml.charCodeAt(at + 1);
      if (first === SLASH) return endOf(xml, '>', at);
      if (first === BANG || first === QUESTION) { pos = afterRemark(xml, at); continue; }
      let i = nameEnd(xml, at + 1);
      if (xml.charCodeAt(i - 1) !== 99 /* c */) { pos = skip(xml, at); continue; }

      column++;
      let style = 0;
      let type = 'n';
      let extra: Record<string, string> | undefined;
      let empty = false;
      for (;;) {
        let code = xml.charCodeAt(i);
        while (code === 32 || code === 10 || code === 13 || code === 9) code = xml.charCodeAt(++i);
        if (code === GT) { i++; break; }
        if (code === SLASH) { empty = true; i += 2; break; }
        const equals = xml.indexOf('=', i);
        let open = equals + 1;
        while (xml.charCodeAt(open) === 32) open++;
        const quote = xml.charCodeAt(open);
        if (equals < 0 || (quote !== QUOTE && quote !== APOSTROPHE)) throw new Error('Invalid XML in a sheet');
        const end = xml.indexOf(quote === QUOTE ? '"' : "'", open + 1);
        if (end < 0) throw new Error('Unexpected end of XML');
        const longName = equals === i + 1 ? '' : xml.slice(i, equals).trim();
        if (longName.length > 1) {
          extra ??= {};
          extra[longName] = decodeXml(xml.slice(open + 1, end));
        } else if (code === 114 /* r */) column = columnOf(xml, open + 1, end) || column;
        else if (code === 115 /* s */) style = Number(xml.slice(open + 1, end)) || 0;
        else if (code === 116 /* t */) type = xml.slice(open + 1, end);
        i = end + 1;
      }
      if (column > MAX_COLUMN) throw new Error('XLSX column exceeds Excel limits');
      if (empty) {
        handler.cell(row, column, style, type, undefined, undefined, undefined, extra);
        pos = i;
        continue;
      }

      let value: string | undefined;
      let formula: FormulaSource | undefined;
      let inline: XmlElement | undefined;
      for (;;) {
        const inner = xml.indexOf('<', i);
        if (inner < 0) throw new Error('Unexpected end of XML');
        const next = xml.charCodeAt(inner + 1);
        if (next === SLASH) { i = endOf(xml, '>', inner); break; }
        if (next === BANG || next === QUESTION) { i = afterRemark(xml, inner); continue; }
        const name = nameEnd(xml, inner + 1);
        const last = xml.charCodeAt(name - 1);
        const short = name === inner + 2 || xml.charCodeAt(name - 2) === COLON;
        if (short && (last === 118 /* v */ || last === 102 /* f */)) {
          const close = tagEnd(xml, name);
          const selfClosing = xml.charCodeAt(close - 1) === SLASH;
          let text = '';
          if (selfClosing) i = close + 1;
          else {
            const end = xml.indexOf('<', close);
            if (end < 0) throw new Error('Unexpected end of XML');
            if (xml.charCodeAt(end + 1) === SLASH) {
              text = decodeXml(xml.slice(close + 1, end));
              i = endOf(xml, '>', end);
            } else {
              // A comment or CDATA in the middle.
              const scan = new XmlScanner(xml, inner);
              scan.next();
              text = textOf(scan.tree());
              i = scan.pos;
            }
          }
          if (last === 118) value = text;
          else formula = { text: text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text, attrs: name === close || xml.charCodeAt(name) === SLASH ? undefined : readAttributes(xml, name, selfClosing ? close - 1 : close) };
        } else if (last === 115 && xml.charCodeAt(name - 2) === 105 /* is */) {
          const scan = new XmlScanner(xml, inner);
          if (scan.next() === OPEN) inline = scan.tree();
          i = scan.pos;
        } else i = skip(xml, inner);
      }
      handler.cell(row, column, style, type, value, formula, inline, extra);
      pos = i;
    }
  }
}

function nameEnd(xml: string, from: number): number {
  let i = from;
  while (i < xml.length && !isNameEnd(xml.charCodeAt(i))) i++;
  return i;
}
/** The ">" that closes a tag; a quoted attribute may hold another. */
function tagEnd(xml: string, from: number): number {
  if (xml.charCodeAt(from) === GT) return from;
  const close = xml.indexOf('>', from);
  if (close < 0) throw new Error('Unexpected end of XML');
  const quote = xml.indexOf('"', from);
  if ((quote < 0 || quote > close) && !xml.slice(from, close).includes("'")) return close;
  let open = 0;
  for (let i = from; i < xml.length; i++) {
    const code = xml.charCodeAt(i);
    if (open) { if (code === open) open = 0; }
    else if (code === QUOTE || code === APOSTROPHE) open = code;
    else if (code === GT) return i;
  }
  throw new Error('Unexpected end of XML');
}
function endOf(xml: string, what: string, from: number): number {
  const at = xml.indexOf(what, from);
  if (at < 0) throw new Error('Unexpected end of XML');
  return at + what.length;
}
/** Past a comment or a processing instruction. */
const afterRemark = (xml: string, at: number) => endOf(xml, xml.charCodeAt(at + 1) === BANG ? '-->' : '?>', at);
function skip(xml: string, at: number): number {
  const scan = new XmlScanner(xml, at);
  if (scan.next() === OPEN) scan.skip();
  return scan.pos;
}
/** Column of an address such as `AB12`, or 0. */
function columnOf(xml: string, from: number, to: number): number {
  let column = 0;
  for (let i = from; i < to; i++) {
    const code = xml.charCodeAt(i) & ~32;
    if (code < 65 || code > 90) break;
    column = column * 26 + code - 64;
  }
  return column;
}
function rowOfFirstCell(xml: string, from: number): number | undefined {
  const cell = /\s*<(?:\w+:)?c\s[^>]*?\br="[A-Z]+(\d+)"/y;
  cell.lastIndex = from;
  const match = cell.exec(xml);
  return match ? Number(match[1]) : undefined;
}

export interface SheetText {
  /** Everything before the rows, the root element's tag included. */
  head: string;
  /** Everything after them. */
  tail: string;
}

/** The tag that starts the rows; a quoted attribute may hold a ">". */
const DATA_START = /<((?:[\w.-]+:)?)sheetData(?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*(\/?)>/;

/** Splits a sheet's text, arriving in pieces, into rows to read at once and the settings around them. */
export class SheetReader {
  private text = '';
  private state: 'head' | 'rows' | 'tail' = 'head';
  private head = '';
  /** `</row>`, with the file's prefix. */
  private rowEnd = '</row>';
  /** `</sheetData`: a space can follow. */
  private dataEnd = '</sheetData';
  private readonly rows: RowParser;

  constructor(handler: RowHandler) { this.rows = new RowParser(handler); }

  push(piece: string): void {
    this.text += piece;
    if (this.state === 'head') {
      const match = DATA_START.exec(this.text);
      if (!match) return;
      this.head = this.text.slice(0, match.index);
      this.text = this.text.slice(match.index + match[0].length);
      this.rowEnd = `</${match[1]}row>`;
      this.dataEnd = `</${match[1]}sheetData`;
      this.state = match[2] ? 'tail' : 'rows';
    }
    if (this.state !== 'rows') return;
    const end = this.text.indexOf(this.dataEnd);
    const close = end < 0 ? -1 : this.text.indexOf('>', end);
    // The rest of the tag is still to come.
    if (end >= 0 && close < 0) return;
    const upTo = end >= 0 ? end : this.text.lastIndexOf(this.rowEnd) + this.rowEnd.length;
    if (end < 0 && upTo < this.rowEnd.length) return;
    this.rows.parse(this.text, 0, upTo);
    this.text = this.text.slice(end >= 0 ? close + 1 : upTo);
    if (end >= 0) this.state = 'tail';
  }

  /** The settings before the rows, once the rows have begun. */
  get before(): string | undefined { return this.state === 'head' ? undefined : this.head; }

  finish(): SheetText {
    // Better no sheet than one that looks empty and is saved that way.
    if (this.state === 'rows' || (this.state === 'head' && /<(?:[\w.-]+:)?sheetData\b/.test(this.text))) throw new Error('Unexpected end of XML');
    return this.state === 'head' ? { head: this.text, tail: '' } : { head: this.head, tail: this.text };
  }
}
