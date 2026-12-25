// Reads one sheet into the model.

import { dateToSerial } from '@alaarab/ogrid-core/number-format';
import { parseAddress, parseRange } from './address';
import { Cell, DateValue, FormulaValue, Row, type PlainValue, type SharedFormula, type Stored } from './cells';
import { readConditionalFormats } from './conditionalFormatting';
import { readDrawing } from './drawing';
import { readNotes } from './notes';
import type { SourcePackage } from './package';
import { SheetReader, type FormulaSource, type RowHandler } from './rowParser';
import { SECTIONS } from './sections';
import type { Section, SheetContent } from './sheetContent';
import { readText, type SharedString } from './sharedStrings';
import type { Steps } from './steps';
import type { StyleTable } from './styles';
import { readTable } from './tableParts';
import type { CellErrorValue, ErrorCode } from './types';
import { freeze } from './types';
import { readValidations, VALIDATIONS_EXT } from './validations';
import { FORMATS_EXT } from './conditionalFormatting';
import { child, decodeExcelText, isOn, kids, localName, number, OPEN, parseXml, relIdOf, xmlOf, XmlScanner, type XmlElement } from './xml';

/** What sheets of one file have in common. */
export interface SheetContext {
  pkg: SourcePackage;
  styles: StyleTable;
  strings: readonly SharedString[];
  date1904: boolean;
  /** Metadata records (`cm`) that mark an array formula as one that spills by itself. */
  dynamicRecords: ReadonlySet<string>;
  /** Workbook image id for a picture's part. */
  image(part: string): number;
}

const errors = new Map<string, CellErrorValue>();
function errorValue(code: string): CellErrorValue {
  let value = errors.get(code);
  if (!value) errors.set(code, value = freeze({ error: code as ErrorCode }));
  return value;
}

/** The last day Excel knows, 9999-12-31. */
const LAST_DATE = 2_958_466;

/** A cell's value from the way the file writes it. */
export function readValue(type: string, text: string | undefined, isDate: boolean, { strings, date1904 }: Pick<SheetContext, 'strings' | 'date1904'>, inline?: XmlElement): PlainValue {
  if (inline && type === 'inlineStr') return readText(inline);
  if (text === undefined) return null;
  switch (type) {
    case 's': {
      if (text === '') return null;
      const value = strings[Number(text)];
      if (value === undefined) throw new Error('Invalid XLSX shared string');
      return value;
    }
    case 'str': case 'inlineStr': return decodeExcelText(text);
    case 'b': return isOn(text.trim());
    case 'e': return errorValue(text.trim());
    case 'd': {
      const time = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(text) ? text : `${text}${text.includes('T') ? '' : 'T00:00:00'}Z`);
      return Number.isNaN(time) ? text : new DateValue(dateToSerial(new Date(time), date1904), date1904);
    }
    default: {
      if (text.trim() === '') return null;
      const value = Number(text);
      if (Number.isNaN(value)) return decodeExcelText(text);
      return isDate && value >= 0 && value < LAST_DATE ? new DateValue(value, date1904) : value;
    }
  }
}

/** Builds rows and cells as the parser finds them. */
class ContentBuilder implements RowHandler {
  private row_: Row | undefined;
  private readonly shared = new Map<string, SharedFormula>();

  constructor(private readonly content: SheetContent, private readonly context: SheetContext) {}

  row(index: number, attrs: Record<string, string>): undefined {
    const { content } = this;
    const row = content.rows.get(index) ?? content.rows.add(new Row(content.worksheet, index));
    this.row_ = row;
    if (attrs.ht !== undefined) row.load(number(attrs.ht), isOn(attrs.customHeight));
    if (attrs.s !== undefined && isOn(attrs.customFormat)) row.styleId = Number(attrs.s) || 0;
    if (attrs.hidden !== undefined) row.hidden = isOn(attrs.hidden);
    if (attrs.outlineLevel !== undefined) row.outlineLevel = Number(attrs.outlineLevel) || 0;
    if (attrs.collapsed !== undefined) row.collapsed = isOn(attrs.collapsed);
    if (attrs.thickTop ?? attrs.thickBot ?? attrs.ph) {
      row.attrs = Object.fromEntries(Object.entries(attrs).filter(([key]) => key === 'thickTop' || key === 'thickBot' || key === 'ph'));
    }
    return undefined;
  }

  cell(rowIndex: number, column: number, style: number, type: string, text: string | undefined, formula: FormulaSource | undefined, inline: XmlElement | undefined, extra: Record<string, string> | undefined): void {
    const { content, context } = this;
    const row = this.row_ as Row;
    const cell = new Cell(row, column);
    cell.styleId = style;
    const value = text === undefined && !inline ? null : readValue(type, text, type === 'n' && context.styles.isDate(style), context, inline);
    const dynamic = extra?.cm !== undefined && context.dynamicRecords.has(extra.cm);
    cell.stored = formula ? this.formula(formula, value, rowIndex, column, dynamic) : value;
    if (extra) {
      const { cm, ...rest } = extra;
      const kept = dynamic ? rest : extra;
      if (Object.keys(kept).length) content.cellMetadata.set(cell, kept);
    }
    row.cells[column - 1] = cell;
    if (column > content.width) content.width = column;
  }

  private formula({ text, attrs }: FormulaSource, result: PlainValue, row: number, col: number, dynamic: boolean): Stored {
    if (!attrs) return text === '' ? result : new FormulaValue(text, result);
    const { t, ref, si, ca, ...rest } = attrs;
    const recalculated = ca !== undefined && isOn(ca) ? { ca: '1' } : undefined;
    if (t === 'shared' && si !== undefined) {
      const known = this.shared.get(si);
      if (text !== '') {
        // A cell can come before the one that states its formula.
        const source = known && known.text === '' ? Object.assign(known, { row, col, text }) : { row, col, text };
        this.shared.set(si, source);
        return new FormulaValue(source, result, undefined, false, recalculated);
      }
      const source = known ?? { row, col, text: '' };
      if (!known) this.shared.set(si, source);
      return new FormulaValue(source, result, undefined, false, recalculated);
    }
    if (t === 'array') return new FormulaValue(text, result, ref ?? '', dynamic, recalculated);
    // What-if tables have settings instead of a formula.
    if (t === 'dataTable') return new FormulaValue(text, result, undefined, false, { t, ...(ref ? { ref } : {}), ...recalculated, ...rest });
    return text === '' ? result : new FormulaValue(text, result, undefined, false, recalculated);
  }
}

/** The elements around the rows, as source text. */
function readSections(text: string): { attrs: Record<string, string>; sections: Section[] } {
  const scan = new XmlScanner(text);
  while (scan.next() !== OPEN) if (scan.pos >= text.length) throw new Error('Empty XML part');
  const attrs = scan.attrs();
  const sections: Section[] = [];
  while (scan.pos < text.length) {
    if (scan.next() !== OPEN) continue;
    const name = scan.local;
    const raw = scan.skip();
    // A choice between versions of an element goes where that element would.
    const inner = name === 'AlternateContent' ? kids(child(parseXml(raw), 'Choice'))[0] : undefined;
    sections.push({ name: inner ? localName(inner) : name, raw });
  }
  return { attrs, sections };
}

/** The settings that have a place of their own in the model. */
function readSettings(content: SheetContent, sections: readonly Section[]): void {
  for (const section of sections) {
    const model = SECTIONS[section.name];
    if (model && !section.raw.includes('AlternateContent')) model.read(parseXml(section.raw), content);
  }
  readPrintNames(content, new Map(content.worksheet.builtInNames.map(({ name, formula }) => [name, formula])));
}

/** Reads a sheet's rows as its text comes in, and hands them over instead of keeping them. */
export class SheetStream {
  private readonly reader: SheetReader;

  constructor(private readonly content: SheetContent, context: SheetContext, handler?: (context: SheetContext) => RowHandler) {
    this.reader = new SheetReader(handler?.(context) ?? new ContentBuilder(content, context));
  }
  /** Rows completed by this piece of text. */
  push(piece: string): readonly Row[] {
    this.reader.push(piece);
    // Column widths and views come before the rows, for whoever shows those as they come in.
    if (!this.settingsRead && this.reader.before !== undefined) this.readSettings(this.reader.before);
    return this.content.rows.take();
  }
  private settingsRead = 0;
  private readSettings(xml: string): void {
    const { sections } = readSections(xml);
    readSettings(this.content, sections.slice(this.settingsRead));
    this.settingsRead = sections.length;
  }
  /** Read the settings after the rows, such as merges and filters. */
  finish(): void {
    const { head, tail } = this.reader.finish();
    this.readSettings(head + tail);
  }
}

export function* readSheet(content: SheetContent, part: string, context: SheetContext): Steps {
  const { pkg, styles, date1904 } = context;
  const { worksheet } = content;
  const reader = new SheetReader(new ContentBuilder(content, context));
  for (const piece of pkg.zip.pieces(part)) { reader.push(piece); yield; }
  const { head, tail } = reader.finish();
  const { attrs, sections } = readSections(head + tail);
  content.source = { part, attrs, sections };

  const find = (name: string) => sections.filter((section) => section.name === name);
  const mark = (name: string, print: string) => { for (const section of find(name)) section.print = print; };
  readSettings(content, sections);
  // Where rows are hidden by default, one that is listed is one that shows.
  if (!content.properties.zeroHeight) content.rows.trimEnd();

  const targets = new Map(pkg.rels(part).map(({ id, target }) => [id, target]));
  for (const { raw } of find('hyperlinks')) readLinks(parseXml(raw), content, (id) => id === undefined ? undefined : targets.get(id));
  for (const { raw } of find('dataValidations')) readValidations(raw, content.validations, date1904);
  const extensions = find('extLst').flatMap(({ raw }) => kids(parseXml(raw), 'ext'));
  const extension = (uri: string) => extensions.find((ext) => ext.attrs.uri?.toUpperCase() === uri.toUpperCase());
  const [formats, validations] = [extension(FORMATS_EXT), extension(VALIDATIONS_EXT)];
  if (validations) readValidations(xmlOf(validations), content.validations, date1904, true);
  content.conditionalFormattings = readConditionalFormats(find('conditionalFormatting').map(({ raw }) => raw), formats && xmlOf(formats), styles);

  const picture = find('picture')[0];
  const background = picture && pkg.follow(part, relIdOf(parseXml(picture.raw)));
  if (background) content.background = context.image(background);
  const drawing = find('drawing')[0];
  const drawingPart = drawing && pkg.follow(part, relIdOf(parseXml(drawing.raw)));
  if (drawingPart) {
    content.drawing = { part: drawingPart, ...readDrawing(pkg.text(drawingPart) ?? '', content, {
      image: (id) => { const target = pkg.follow(drawingPart, id); return target === undefined ? undefined : context.image(target); },
      target: (id) => { const rel = pkg.rels(drawingPart).find((item) => item.id === id); return rel?.external ? rel.target : undefined; },
      part: (id) => { const target = pkg.follow(drawingPart, id); return target === undefined ? undefined : pkg.text(target); },
    }) };
  }
  for (const section of find('tableParts')) {
    for (const item of kids(parseXml(section.raw), 'tablePart')) {
      const target = pkg.follow(part, relIdOf(item));
      const table = target && readTable(worksheet, target, pkg.text(target) ?? '');
      if (table) content.tables.push(table);
    }
  }
  readComments(content, part, context);

  for (const [name, model] of Object.entries(SECTIONS)) {
    const state = model.state(content);
    if (state !== undefined) mark(name, JSON.stringify(state));
  }
  mark('hyperlinks', linksPrint(content));
  mark('dataValidations', JSON.stringify(content.validations.list()));
  mark('conditionalFormatting', JSON.stringify(content.conditionalFormattings));
  mark('picture', String(content.background));
  content.rulePrints = { formats: JSON.stringify(content.conditionalFormattings), validations: JSON.stringify(content.validations.list()) };
}

/** Excel keeps print areas and repeated rows as names of the sheet. */
function readPrintNames({ pageSetup }: SheetContent, names: ReadonlyMap<string, string>): void {
  const parts = (name: string) => (names.get(name)?.match(/(?:'(?:[^']|'')*'|[^',])+/g) ?? []).map((part) => part.slice(part.lastIndexOf('!') + 1).replace(/\$/g, '').trim());
  const area = parts('_xlnm.Print_Area');
  if (area.length && area.every((part) => parseRange(part))) pageSetup.printArea = area.join('&&');
  for (const title of parts('_xlnm.Print_Titles')) {
    if (/^\d+:\d+$/.test(title)) pageSetup.printTitlesRow = title;
    else if (/^[A-Z]+:[A-Z]+$/i.test(title)) pageSetup.printTitlesColumn = title;
  }
}

function readLinks(node: XmlElement, content: SheetContent, target: (id: string) => string | undefined): void {
  for (const item of kids(node, 'hyperlink')) {
    const { ref = '', location, tooltip, display } = item.attrs;
    const address = target(relIdOf(item) ?? '');
    const to = `${address ?? ''}${location ? `#${location}` : ''}`;
    if (!to) continue;
    const link = { target: to, ...(tooltip ? { tooltip } : {}), ...(display ? { display } : {}) };
    const at = parseAddress(ref);
    const range = at ? undefined : parseRange(ref);
    if (at) content.links.cells.set(content.row(at.row).getCell(at.col), link);
    else if (range) content.links.ranges.push({ range, link });
  }
}
/** The sheet's links as text, to see whether any changed. */
export const linksPrint = ({ links }: SheetContent): string =>
  JSON.stringify([[...links.cells].map(([cell, link]) => [cell.row, cell.col, link]), links.ranges]);

function readComments(content: SheetContent, part: string, { pkg }: SheetContext): void {
  const [comments] = pkg.targets(part, 'comments');
  const legacy = content.source?.sections.find((section) => section.name === 'legacyDrawing');
  const boxes = legacy && pkg.follow(part, relIdOf(parseXml(legacy.raw)));
  const text = comments && pkg.text(comments);
  const shapes = text ? readNotes(text, boxes && pkg.text(boxes), content) : new Map();
  if (comments || boxes) content.noteSource = { ...(comments ? { comments } : {}), ...(boxes ? { boxes } : {}), shapes, print: content.notes.print() };
  for (const threads of pkg.targets(part, 'threadedComment')) {
    for (const item of kids(parseXml(pkg.text(threads) ?? ''), 'threadedComment')) {
      const at = parseAddress(item.attrs.ref ?? '');
      if (!at) continue;
      const cell = content.row(at.row).getCell(at.col);
      content.threads.set(cell, [...content.threads.get(cell) ?? [], item]);
    }
  }
}
