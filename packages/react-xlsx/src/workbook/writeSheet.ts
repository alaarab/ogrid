// Writes one sheet: its cells, its settings, and the parts that hang on it.

import { columnLetter, encodeRange, type Range } from './address';
import { DateValue, FormulaValue, type Cell, type PlainValue, type Row, type SharedFormula } from './cells';
import { FORMATS_EXT, writeConditionalFormats, X14_NS } from './conditionalFormatting';
import { drawingChanged, REL_NS, writeDrawing } from './drawing';
import { writeNoteBoxes, writeNotes } from './notes';
import { RelationshipList, type PackageBuilder, type SourcePackage } from './package';
import { linksPrint } from './readSheet';
import { SECTION_ORDER, SECTIONS } from './sections';
import type { SheetContent } from './sheetContent';
import { sharedXml, type StringTable } from './sharedStrings';
import { MAIN_NS, type StyleTable } from './styles';
import { tablePrint, writeTable } from './tableParts';
import { VALIDATIONS_EXT, writeValidations } from './validations';
import type { Table } from './tables';
import { element, escapeAttribute, escapeExcelText, escapeText, kids, parseXml, tag, xmlOf, XML_HEADER } from './xml';

const SPREADSHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
/** The most text Excel can hold in a cell. It can't open a file with more. */
const MAX_TEXT = 32_767;

export interface SheetWriteContext {
  builder: PackageBuilder;
  source: SourcePackage | undefined;
  styles: StyleTable;
  /** Where texts are kept. Without it every cell has its own. */
  strings: StringTable | undefined;
  date1904: boolean;
  /** The metadata record that marks a formula as spilling by itself. */
  dynamicRecord(): string;
  imagePart(id: number): string;
  tableId(table: Table): number;
}

// ---- Cells --------------------------------------------------------------------

interface SharedGroup { id: number; range: Range; count: number; text: string; row: number; col: number }

export interface RowSurvey {
  shared: ReadonlyMap<SharedFormula, SharedGroup>;
  /** Some formula spills. */
  dynamic: boolean;
  /** Some formula has no result yet. */
  unsolved: boolean;
  /** The next free number for a shared formula. */
  nextId: number;
}

/** What has to be known about rows before the first of their cells is written. */
export function surveyRows(rows: readonly Row[], styles: StyleTable, firstId = 0): RowSurvey {
  const shared = new Map<SharedFormula, SharedGroup>();
  const dated = new Map<string, number>();
  let dynamic = false;
  let unsolved = false;
  for (const { index, cells } of rows) for (const cell of cells) {
    const stored = cell?.stored;
    if (!cell || typeof stored !== 'object') continue;
    const value = stored instanceof FormulaValue ? stored.result : stored;
    // A date is a number with a date format, so one without a format gets one, as when it is typed into Excel.
    if (value instanceof DateValue && !styles.get(cell.styleId).numFmt) {
      const key = `${cell.styleId} ${value.defaultFormat}`;
      const id = dated.get(key) ?? styles.add({ ...styles.get(cell.styleId), numFmt: value.defaultFormat });
      dated.set(key, id);
      cell.styleId = id;
    }
    if (!(stored instanceof FormulaValue)) continue;
    if (stored.dynamic) dynamic = true;
    if (stored.result === null) unsolved = true;
    const { source } = stored;
    if (typeof source === 'string') continue;
    const group = shared.get(source);
    if (!group) {
      shared.set(source, { id: -1, count: 1, row: index, col: cell.col, text: stored.textAt(index, cell.col), range: { top: index, bottom: index, left: cell.col, right: cell.col } });
      continue;
    }
    group.count++;
    group.range.bottom = index;
    if (cell.col < group.range.left) group.range.left = cell.col;
    if (cell.col > group.range.right) group.range.right = cell.col;
  }
  let nextId = firstId;
  for (const [source, group] of shared) {
    // Excel expects the formula in the block's top-left cell. Anything else gets formulas of its own.
    if (group.count > 1 && group.col === group.range.left && group.text !== '') group.id = nextId++;
    else shared.delete(source);
  }
  return { shared, dynamic, unsolved, nextId };
}

class CellWriter {
  constructor(private readonly content: SheetContent, private readonly shared: ReadonlyMap<SharedFormula, SharedGroup>, private readonly context: SheetWriteContext) {
    this.styledColumns = content.columns.runs.some((run) => run.styleId);
  }
  private readonly styledColumns: boolean;

  row(row: Row): string {
    let cells = '';
    for (const cell of row.cells) if (cell) cells += this.cell(cell, row);
    const { height, styleId, hidden, outlineLevel, collapsed, attrs } = row;
    const settings = (styleId ? ` s="${styleId}" customFormat="1"` : '') + (height === undefined ? '' : ` ht="${height}"${row.customHeight ? ' customHeight="1"' : ''}`)
      + (hidden ? ' hidden="1"' : '') + (outlineLevel ? ` outlineLevel="${outlineLevel}"` : '') + (collapsed ? ' collapsed="1"' : '')
      + (attrs ? Object.entries(attrs).map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`).join('') : '');
    // In a sheet that hides rows by default, being listed at all is what makes a row visible.
    if (!cells) return settings || this.content.properties.zeroHeight ? `<row r="${row.index}"${settings}/>` : '';
    return `<row r="${row.index}"${settings}>${cells}</row>`;
  }

  private cell(cell: Cell, row: Row): string {
    const { stored, styleId, col } = cell;
    const extra = this.content.cellMetadata.size ? this.content.cellMetadata.get(cell) : undefined;
    if (stored === null && !styleId && !extra) {
      // A plain cell in a styled row or column has to say that it is plain.
      if (!row.styleId && !(this.styledColumns && this.content.columns.at(col)?.styleId)) return '';
    }
    let open = `<c r="${columnLetter(col)}${row.index}"${styleId ? ` s="${styleId}"` : ''}`;
    if (extra) for (const key in extra) open += ` ${key}="${escapeAttribute(extra[key] as string)}"`;
    if (typeof stored === 'number') return `${open}><v>${stored}</v></c>`;
    if (stored === null) return `${open}/>`;
    if (stored instanceof FormulaValue) {
      if (stored.dynamic) open += ` cm="${this.context.dynamicRecord()}"`;
      const { result } = stored;
      const formula = this.formula(stored, row.index, col);
      if (typeof result === 'string') return `${open} t="str">${formula}<v>${escapeExcelText(result)}</v></c>`;
      return this.value(open, result, formula);
    }
    return this.value(open, stored, '');
  }

  private value(open: string, value: PlainValue, formula: string): string {
    if (value === null) return `${open}>${formula}</c>`;
    if (typeof value === 'number') return `${open}>${formula}<v>${value}</v></c>`;
    if (typeof value === 'boolean') return `${open} t="b">${formula}<v>${value ? 1 : 0}</v></c>`;
    if (value instanceof DateValue) return `${open}>${formula}<v>${value.serial}</v></c>`;
    if (typeof value === 'object' && 'error' in value) return `${open} t="e">${formula}<v>${value.error}</v></c>`;
    const text = typeof value === 'string' && value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value;
    const { strings } = this.context;
    return strings ? `${open} t="s"><v>${strings.add(text)}</v></c>` : `${open} t="inlineStr"><is>${sharedXml(text)}</is></c>`;
  }

  private formula(stored: FormulaValue, row: number, col: number): string {
    const { source, array, attrs } = stored;
    if (attrs?.t) return tag('f', { ...attrs }, escapeText(stored.textAt(row, col)));
    if (array !== undefined) return `<f t="array" ref="${array}"${attrs?.ca ? ' ca="1"' : ''}>${escapeText(stored.textAt(row, col))}</f>`;
    const calculate = attrs?.ca ? ' ca="1"' : '';
    const group = typeof source === 'string' ? undefined : this.shared.get(source);
    if (!group) return `<f${calculate}>${escapeText(stored.textAt(row, col))}</f>`;
    if (group.row === row && group.col === col) return `<f t="shared" ref="${encodeRange(group.range)}" si="${group.id}"${calculate}>${escapeText(group.text)}</f>`;
    return `<f t="shared" si="${group.id}"${calculate}/>`;
  }
}

/** The block of cells the sheet has, formatted ones without a value included. */
function dimensionXml({ rows }: SheetContent): string {
  const used = rows.list().filter((row) => row.cells.length);
  const [first, last] = [used[0], used[used.length - 1]];
  if (!first || !last) return '<dimension ref="A1"/>';
  const left = used.reduce((min, row) => Math.min(min, row.cells.findIndex((cell) => cell) + 1), Number.POSITIVE_INFINITY);
  const right = used.reduce((max, row) => Math.max(max, row.cells.length), 1);
  return tag('dimension', { ref: encodeRange({ top: first.index, bottom: last.index, left: Math.max(1, left), right }) });
}

// ---- The sheet and its parts --------------------------------------------------------

const DATA = SECTION_ORDER.indexOf('sheetData');
const [BEFORE, AFTER] = [SECTION_ORDER.slice(0, DATA), SECTION_ORDER.slice(DATA + 1, -1)];

/** A sheet's XML: the settings before the rows, the rows, and what follows them together with the parts it needs. */
export class SheetXml {
  private readonly rels: RelationshipList;
  /** Elements as the file has them. */
  private readonly found = new Map<string, string[]>();
  private readonly prints: ReadonlyMap<string, string | undefined>;
  private readonly out: Map<string, string>;

  constructor(private readonly content: SheetContent, readonly part: string, private readonly context: SheetWriteContext) {
    this.rels = new RelationshipList(context.source?.rels(part) ?? []);
    const sections = content.source?.sections ?? [];
    for (const { name, raw } of sections) this.found.set(name, [...this.found.get(name) ?? [], raw]);
    this.prints = new Map(sections.map(({ name, print }) => [name, print]));
    this.out = new Map([...this.found].map(([name, raws]) => [name, raws.join('')]));
  }

  private settle(names: readonly string[]): void {
    for (const name of names) {
      const model = SECTIONS[name];
      if (!model) continue;
      const state = model.state(this.content);
      const before = this.found.get(name)?.[0];
      if (before !== undefined && state !== undefined && this.prints.get(name) === JSON.stringify(state)) continue;
      this.out.set(name, model.write(this.content, before === undefined ? element(name) : parseXml(before)));
    }
  }
  private join(names: readonly string[]): string { return names.map((name) => this.out.get(name) ?? '').join(''); }

  /** @param complete All rows are here, so their extent is known. */
  head(complete: boolean): string {
    this.settle(BEFORE);
    if (complete) this.out.set('dimension', dimensionXml(this.content));
    const attrs = { ...this.content.source?.attrs };
    const main = Object.values(attrs).find((value) => value === MAIN_NS || value.endsWith('/spreadsheetml/main')) ?? MAIN_NS;
    return `${XML_HEADER}${tag('worksheet', { ...attrs, xmlns: main, 'xmlns:r': attrs['xmlns:r'] ?? REL_NS }).slice(0, -2)}>${this.join(BEFORE)}<sheetData>`;
  }

  *rows(rows: readonly Row[], { shared }: RowSurvey): Iterable<string> {
    const cells = new CellWriter(this.content, shared, this.context);
    for (const row of rows) {
      const xml = cells.row(row);
      if (xml) yield xml;
    }
  }

  tail(): string {
    const { content, context, out, rels, found, prints } = this;
    this.settle(AFTER);
    writeRules(content, out, context);
    if (!found.has('hyperlinks') || prints.get('hyperlinks') !== linksPrint(content)) {
      rels.drop('hyperlink');
      out.set('hyperlinks', linksXml(content, rels));
    }
    if (!found.has('picture') || prints.get('picture') !== String(content.background)) {
      const { background } = content;
      out.set('picture', background === undefined ? '' : tag('picture', { 'xmlns:r': REL_NS, 'r:id': rels.add('image', context.imagePart(background)) }));
    }
    writeDrawingPart(content, out, rels, context);
    writeNoteParts(content, out, rels, context);
    writeTables(content, out, rels, context);
    const unknown = [...out.keys()].filter((name) => !SECTION_ORDER.includes(name));
    return `</sheetData>${this.join(AFTER)}${this.join(unknown)}${this.join(['extLst'])}</worksheet>`;
  }

  /** Add the sheet to the package, now that `tail` has said what it points to. A `null` content was written already. */
  finish(content: (() => Iterable<string>) | null): void {
    this.context.builder.put(this.part, `${SPREADSHEET}.worksheet+xml`, content, this.rels);
  }
}

/** Put a whole sheet and all it needs into the package. Cells are written later, when the package is. */
export function writeSheet(content: SheetContent, part: string, survey: RowSurvey, context: SheetWriteContext): void {
  const xml = new SheetXml(content, part, context);
  const [head, tail] = [xml.head(true), xml.tail()];
  xml.finish(function* () {
    yield head;
    yield* xml.rows(content.rows.list(), survey);
    yield tail;
  });
}

/** Conditional formats and validations, each split over the main list and Excel 2010's extensions. */
function writeRules(content: SheetContent, out: Map<string, string>, { styles, date1904 }: SheetWriteContext): void {
  const { rulePrints } = content;
  const sameFormats = rulePrints?.formats === JSON.stringify(content.conditionalFormattings);
  const sameValidations = rulePrints?.validations === JSON.stringify(content.validations.list());
  if (sameFormats && sameValidations) return;
  let extensions = kids(out.get('extLst') ? parseXml(out.get('extLst') as string) : undefined, 'ext');
  const replace = (uri: string, xml: string) => {
    extensions = extensions.filter((ext) => ext.attrs.uri?.toUpperCase() !== uri.toUpperCase());
    if (xml) extensions.push({ name: 'ext', attrs: { 'xmlns:x14': X14_NS, uri }, children: [{ raw: xml }] });
  };
  if (!sameFormats) {
    const { main, extension } = writeConditionalFormats(content.conditionalFormattings, styles);
    out.set('conditionalFormatting', main);
    replace(FORMATS_EXT, extension);
  }
  if (!sameValidations) {
    const { main, extension } = writeValidations(content.validations, date1904);
    out.set('dataValidations', main);
    replace(VALIDATIONS_EXT, extension);
  }
  out.set('extLst', extensions.length ? tag('extLst', {}, extensions.map(xmlOf).join('')) : '');
}

function linksXml({ links }: SheetContent, rels: RelationshipList): string {
  const all = [...[...links.cells].map(([cell, link]) => ({ ref: cell.address, link })), ...links.ranges.map(({ range, link }) => ({ ref: encodeRange(range), link }))];
  const inner = all.map(({ ref, link: { target, tooltip, display } }) => {
    // The part after "#" has an attribute of its own, whether it is a place in this file or in another.
    const hash = target.indexOf('#');
    const address = hash < 0 ? target : target.slice(0, hash);
    return tag('hyperlink', { ref, 'r:id': address ? rels.add('hyperlink', webAddress(address), true) : undefined, location: hash < 0 ? undefined : target.slice(hash + 1), tooltip, display });
  }).join('');
  return inner && tag('hyperlinks', { 'xmlns:r': REL_NS }, inner);
}
/** Excel calls a file damaged when an address holds characters addresses can't. */
const webAddress = (target: string) => target.trim().replace(/[\s"<>^`{|}#]/g, (character, at: number, text: string) => character === '#' && text.indexOf('#') === at ? character : encodeURIComponent(character));

function writeDrawingPart(content: SheetContent, out: Map<string, string>, rels: RelationshipList, { builder, source, imagePart }: SheetWriteContext): void {
  const { drawing } = content;
  if (drawing.part && !drawingChanged(drawing)) return;
  if (!drawing.items.length) {
    if (drawing.part) { rels.drop('drawing'); out.set('drawing', ''); }
    return;
  }
  const part = drawing.part ?? builder.freeName('xl/drawings/drawing', 'xml');
  const own = new RelationshipList(source?.rels(part) ?? []);
  const xml = writeDrawing(drawing, content, { imageRel: (id) => own.add('image', imagePart(id)), linkRel: (target) => own.add('hyperlink', target.startsWith('#') ? target : webAddress(target), true) });
  // Pictures that were taken out leave the file too.
  own.prune(xml);
  builder.put(part, 'application/vnd.openxmlformats-officedocument.drawing+xml', xml, own);
  out.set('drawing', tag('drawing', { 'xmlns:r': REL_NS, 'r:id': rels.add('drawing', part) }));
}

function writeNoteParts(content: SheetContent, out: Map<string, string>, rels: RelationshipList, { builder, source }: SheetWriteContext): void {
  const { noteSource, notes } = content;
  writeThreads(content, rels, builder, source);
  if (noteSource?.print === notes.print()) return;
  const { comments, boxes, shapes } = noteSource ?? {};
  if (!notes.cells.size && !comments) return;
  const boxesXml = writeNoteBoxes(content, boxes && source?.text(boxes), shapes);
  const hasBoxes = notes.cells.size > 0 || (boxesXml.match(/<v:shape[\s>]/g)?.length ?? 0) > 0;
  if (notes.cells.size) {
    const part = comments ?? builder.freeName('xl/comments', 'xml');
    builder.put(part, `${SPREADSHEET}.comments+xml`, writeNotes(content));
    rels.add('comments', part);
  } else rels.drop('comments');
  if (hasBoxes) {
    const part = boxes ?? builder.freeName('xl/drawings/vmlDrawing', 'vml');
    builder.put(part, 'application/vnd.openxmlformats-officedocument.vmlDrawing', boxesXml, new RelationshipList(source?.rels(part) ?? []));
    out.set('legacyDrawing', tag('legacyDrawing', { 'xmlns:r': REL_NS, 'r:id': rels.add('vmlDrawing', part) }));
  } else {
    rels.drop('vmlDrawing', (rel) => rel.target === boxes);
    out.set('legacyDrawing', '');
  }
}

/** Conversations stay with their cell, and go when its note does. */
function writeThreads(content: SheetContent, rels: RelationshipList, builder: PackageBuilder, source: SourcePackage | undefined): void {
  const part = rels.items.find((rel) => rel.type.endsWith('/threadedComment'))?.target;
  const xml = part && source?.text(part);
  if (!part || !xml) return;
  const threads = [...content.threads].filter(([cell]) => content.notes.cells.has(cell)).flatMap(([cell, items]) => items.map((item) => ({ ...item, attrs: { ...item.attrs, ref: cell.address } })));
  if (!threads.length) { rels.drop('threadedComment'); return; }
  builder.put(part, source?.typeOf(part) ?? '', XML_HEADER + xmlOf({ ...parseXml(xml), children: threads }));
}

function writeTables({ tables }: SheetContent, out: Map<string, string>, rels: RelationshipList, { builder, source, tableId }: SheetWriteContext): void {
  const kept = new Set(tables.map((table) => table.source?.part));
  rels.drop('table', (rel) => !kept.has(rel.target));
  const inner = tables.map((table) => {
    table.matchHeader();
    const part = table.source?.part ?? builder.freeName('xl/tables/table', 'xml');
    if (table.source?.print === tablePrint(table)) builder.keep(part);
    else builder.put(part, `${SPREADSHEET}.table+xml`, writeTable(table, tableId(table)), new RelationshipList(source?.rels(part) ?? []));
    return tag('tablePart', { 'r:id': rels.add('table', part) });
  }).join('');
  out.set('tableParts', inner && tag('tableParts', { 'xmlns:r': REL_NS, count: tables.length }, inner));
}
