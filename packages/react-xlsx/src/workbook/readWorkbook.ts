// Opens an .xlsx file. The workbook's own parts are read right away; a sheet
// is read when something first asks for its content.

import { readCoreProperties } from './documentProperties';
import { openPackage, PackageBuilder, type SourcePackage } from './package';
import { isAffected, moveXml } from './structure';
import { readSheet, type SheetContext } from './readSheet';
import type { SheetContent } from './sheetContent';
import { readStrings, type SharedString } from './sharedStrings';
import { runThrough, type Steps } from './steps';
import { readColor, StyleTable } from './styles';
import type { ColorValue, ImageExtension, WorkbookView, WorksheetState } from './types';
import { readTable } from './tableParts';
import type { Table } from './tables';
import { Workbook, type WorkbookSource } from './workbook';
import type { Worksheet } from './worksheet';
import { child, descendants, isOn, kids, localName, number, openingTag, parseXml, readAttributes, relIdOf, textOf, type XmlElement } from './xml';

export interface ReadXlsxOptions {
  /** Refuse files that unpack to more than this many bytes. */
  maxUncompressedBytes?: number;
}

/** Carried parts with references that follow worksheet edits. */
const MOVE_PART = /(?:chart|chartex|pivotTable|pivotCacheDefinition|controlproperties)\+xml$/i;

/** The file behind a workbook. Copies of the workbook share it. */
export class WorkbookFile implements WorkbookSource {
  private moveParts: boolean | undefined;
  get hasMoveParts(): boolean {
    return this.moveParts ??= this.pkg.zip.names.some((part) => MOVE_PART.test(this.pkg.typeOf(part)));
  }

  /** Bring deferred consumers up to date before saving or retaining another batch of moves. */
  applyMoves(workbook: Workbook): void {
    if (!workbook.moves.length) return;
    openStaleSheets(workbook, this.pkg);
    if (this.hasMoveParts) {
      const parts = new Map(workbook.movedParts);
      const owners = new Map(workbook.tabs.map((tab) => [tab.part, tab.id]));
      // Follow the same relationships as export, once per part even when two sheets share it.
      const walk = new PackageBuilder(this.pkg, (part, type, owner) => {
        if (!MOVE_PART.test(type)) return undefined;
        const before = parts.get(part) ?? this.pkg.text(part) ?? '';
        const after = workbook.moves.reduce((xml, move) => moveXml(xml, owners.get(owner), move), before);
        if (after !== before) parts.set(part, after);
        return undefined;
      });
      for (const tab of workbook.tabs) if (tab.part) walk.keep(tab.part);
      walk.keep(this.part);
      workbook.movedParts = parts;
    }
    workbook.clearMoves();
  }

  private table: readonly SharedString[] | undefined;
  private reading: Steps<readonly SharedString[]> | undefined;
  private dynamic: ReadonlySet<string> | undefined;
  /** What the parts that have a place in the model said when read. */
  prints = { core: '', app: '' };

  constructor(
    readonly pkg: SourcePackage,
    /** The workbook part. */
    readonly part: string,
    /** Its root element with everything in it. */
    readonly node: XmlElement,
    readonly styles: StyleTable,
  ) {}

  private target(kind: string): string | undefined { return this.pkg.targets(this.part, kind)[0]; }
  get stringsPart(): string | undefined { return this.target('sharedStrings'); }
  get stylesPart(): string | undefined { return this.target('styles'); }
  get themePart(): string | undefined { return this.target('theme'); }
  get metadataPart(): string | undefined { return this.target('sheetMetadata'); }

  get strings(): readonly SharedString[] {
    return this.table ?? runThrough(this.readStrings());
  }
  /** Read the shared texts. Whoever asks while that is going on helps it along. */
  *readStrings(): Steps<readonly SharedString[]> {
    const { stringsPart } = this;
    while (!this.table) {
      this.reading ??= readStrings(stringsPart ? this.pkg.zip.pieces(stringsPart) : []);
      let step: IteratorResult<void, readonly SharedString[]>;
      try {
        step = this.reading.next();
      } catch (error) {
        // Whoever asks next is told the same.
        this.reading = undefined;
        throw error;
      }
      if (step.done) this.table = step.value;
      else yield;
    }
    this.reading = undefined;
    return this.table;
  }
  private get dynamicRecords(): ReadonlySet<string> {
    return (this.dynamic ??= readDynamicRecords(this.metadataPart && this.pkg.text(this.metadataPart)));
  }

  *read(content: SheetContent): Steps {
    const { workbook, part } = content.worksheet;
    if (part === undefined) return;
    yield* this.readStrings();
    yield* readSheet(content, part, this.context(workbook));
  }
  /** What reading a sheet needs to know about the rest of the file. */
  context({ images, properties }: Workbook): SheetContext {
    const { pkg, styles, strings, dynamicRecords } = this;
    return { pkg, styles, strings, dynamicRecords, date1904: properties.date1904 === true, image: (part) => imageFor(images, pkg, part) };
  }

  tabColor(worksheet: Worksheet): ColorValue | undefined {
    const head = this.pkg.zip.peek(worksheet.part as string, (text) => /<(?:[\w.-]+:)?(?:sheetData|sheetViews|dimension|sheetFormatPr)[\s/>]|<\/(?:[\w.-]+:)?sheetPr>/.test(text));
    const source = /<(?:[\w.-]+:)?tabColor\b[^>]*>/.exec(head)?.[0];
    return source ? readColor(parseXml(source.endsWith('/>') ? source : source.replace(/>$/, '/>'))) : undefined;
  }

  tables(worksheet: Worksheet): Table[] {
    const parts = worksheet.part === undefined ? [] : this.pkg.targets(worksheet.part, 'table');
    return parts.flatMap((part) => readTable(worksheet, part, this.pkg.text(part) ?? '') ?? []);
  }
  /** Id and name of each table on a sheet, without reading more than the start of its part. */
  tableIds(part: string): Array<{ part: string; id: number; name: string }> {
    return this.pkg.targets(part, 'table').map((table) => {
      const source = TABLE.exec(this.pkg.zip.peek(table, (text) => TABLE.test(text)))?.[2] ?? '';
      const { id, displayName, name } = readAttributes(source, 0, source.length);
      return { part: table, id: Number(id) || 0, name: displayName || name || '' };
    });
  }
  tableNames(part: string): string[] {
    return this.tableIds(part).map(({ name }) => name);
  }
  *hasFormulas(part: string): Steps<boolean> {
    let end = '';
    for (const piece of this.pkg.zip.pieces(part)) {
      if (/<(?:[\w.-]+:)?f[\s/>]/.test(end + piece)) return true;
      end = piece.slice(-40);
      yield;
    }
    return false;
  }
}

/** Read the sheets that mention something renamed, moved or removed since the file was opened, so that they can follow. */
function openStaleSheets(workbook: Workbook, source: SourcePackage): void {
  for (const sheet of workbook.worksheets) {
    if (sheet.opened || sheet.movesSeen >= workbook.moves.length) continue;
    try {
      const moves = workbook.moves.slice(sheet.movesSeen);
      const affected = (part: string) => isAffected(source.text(part) ?? '', moves);
      if (!sheet.part || (!affected(sheet.part) && !source.targets(sheet.part, 'table').some(affected))) continue;
      void sheet.content;
    } catch {
      // A damaged sheet is copied as it is, so that work on the others can be saved.
    }
  }
}

const TABLE = openingTag('table');
const IMAGE_TYPES: Record<string, ImageExtension> = { jpg: 'jpeg', jpeg: 'jpeg', jpe: 'jpeg', png: 'png', gif: 'gif', bmp: 'bmp', tif: 'tiff', tiff: 'tiff', emf: 'emf', wmf: 'wmf', svg: 'svg', webp: 'webp' };

function imageFor(images: Workbook['images'], pkg: SourcePackage, part: string): number {
  const known = images.findIndex((image) => image.part === part);
  if (known >= 0) return known;
  const extension = part.slice(part.lastIndexOf('.') + 1).toLowerCase();
  let bytes: Uint8Array | undefined;
  return images.push({
    part, extension: IMAGE_TYPES[extension] ?? extension as ImageExtension,
    // Pictures can be large; they are unpacked when someone looks at them.
    get buffer() { return (bytes ??= pkg.zip.read(part)); },
  }) - 1;
}

/** Numbers of the metadata records that say "this array formula spills by itself". */
function readDynamicRecords(xml: string | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  if (!xml) return out;
  const root = parseXml(xml);
  const type = kids(child(root, 'metadataTypes')).findIndex((node) => node.attrs.name === 'XLDAPR') + 1;
  const blocks = kids(kids(root, 'futureMetadata').find((node) => node.attrs.name === 'XLDAPR'), 'bk')
    .map((block) => descendants(block, 'dynamicArrayProperties').some((node) => isOn(node.attrs.fDynamic)));
  kids(child(root, 'cellMetadata'), 'bk').forEach((block, i) => {
    if (kids(block, 'rc').some(({ attrs }) => Number(attrs.t) === type && blocks[Number(attrs.v)])) out.add(String(i + 1));
  });
  return out;
}

/** Read an .xlsx or .xlsm file. */
export function readXlsx(data: ArrayBuffer | Uint8Array, { maxUncompressedBytes }: ReadXlsxOptions = {}): Workbook {
  return workbookFrom(openPackage(data, maxUncompressedBytes));
}

export function workbookFrom(pkg: SourcePackage): Workbook {
  const part = pkg.targets('', 'officeDocument')[0] ?? (pkg.has('xl/workbook.xml') ? 'xl/workbook.xml' : undefined);
  if (part?.endsWith('.bin')) throw new Error('Binary .xlsb files are not supported. Save the workbook as .xlsx first');
  const xml = part && pkg.text(part);
  if (!part || !xml) throw new Error('This ZIP file is not an Excel workbook');
  const root = parseXml(xml);
  if (localName(root) !== 'workbook') throw new Error('This Office file is not an Excel workbook');

  const [stylesPart] = pkg.targets(part, 'styles');
  const styles = new StyleTable(stylesPart && pkg.text(stylesPart));
  const file = new WorkbookFile(pkg, part, root, styles);
  const workbook = new Workbook();
  workbook.styles = styles;
  workbook.source = file;
  const [themePart] = pkg.targets(part, 'theme');
  workbook.theme = themePart && pkg.text(themePart);

  const settings = child(root, 'workbookPr')?.attrs;
  if (isOn(settings?.date1904)) workbook.properties.date1904 = true;
  const calculation = child(root, 'calcPr')?.attrs ?? {};
  for (const name of ['fullCalcOnLoad', 'iterate'] as const) if (isOn(calculation[name])) workbook.calcProperties[name] = true;
  for (const name of ['iterateCount', 'iterateDelta'] as const) {
    const value = number(calculation[name]);
    if (value !== undefined) workbook.calcProperties[name] = value;
  }
  workbook.views = kids(child(root, 'bookViews'), 'workbookView').map(({ attrs }) => readView(attrs));

  const ids: number[] = [];
  for (const { attrs, ...node } of kids(child(root, 'sheets'), 'sheet')) {
    const rel = pkg.rels(part).find((item) => item.id === relIdOf({ attrs, ...node }));
    const sheetPart = rel && !rel.external && pkg.has(rel.target) ? rel.target : undefined;
    const taken = Number(attrs.sheetId);
    const id = Number.isInteger(taken) && taken > 0 && !ids.includes(taken) ? taken : Math.max(0, ...ids) + 1;
    ids.push(id);
    // Macro sheets of Excel 5 have no data of their own here.
    if (relIdOf({ attrs, ...node }) === '') { workbook.attach(id, attrs.name ?? '', undefined, attrs.state as WorksheetState | undefined, false); continue; }
    if (!rel || !sheetPart) throw new Error(`The file has no data for worksheet ${attrs.name}`);
    workbook.attach(id, attrs.name ?? '', sheetPart, attrs.state as WorksheetState | undefined, rel.type.endsWith('/worksheet'));
  }

  for (const node of kids(child(root, 'definedNames'), 'definedName')) {
    const { name = '', localSheetId, hidden, comment, ...attrs } = node.attrs;
    const sheetId = localSheetId === undefined ? undefined : ids[Number(localSheetId)];
    const entry = {
      name, formula: textOf(node), ...(sheetId === undefined ? {} : { sheetId }), ...(isOn(hidden) ? { hidden: true } : {}), ...(comment ? { comment } : {}),
      ...(Object.keys(attrs).length ? { attrs } : {}),
    };
    const sheet = name.startsWith('_xlnm.') && sheetId !== undefined ? workbook.getWorksheet(sheetId) : undefined;
    if (sheet) sheet.builtInNames.push(entry);
    else workbook.definedNames.entries.push(entry);
  }
  file.prints = readCoreProperties(workbook, pkg);
  return workbook;
}

function readView(attrs: Record<string, string>): WorkbookView {
  const { visibility } = attrs;
  return Object.fromEntries(Object.entries({
    x: number(attrs.xWindow), y: number(attrs.yWindow), width: number(attrs.windowWidth), height: number(attrs.windowHeight),
    firstSheet: number(attrs.firstSheet), activeTab: number(attrs.activeTab), visibility,
  }).filter(([, value]) => value !== undefined)) as WorkbookView;
}

