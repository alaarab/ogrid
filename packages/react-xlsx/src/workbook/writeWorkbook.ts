// Saves a workbook as .xlsx. What came from a file and wasn't touched goes
// back byte for byte; only what changed, and what depends on it, is written
// anew.

import { decodeRange } from './address';
import { appPropertiesXml, corePropertiesXml, propertyPrints } from './documentProperties';
import { absoluteReference, type DefinedName } from './definedNames';
import { withDynamicRecord } from './metadata';
import { kindOf, PackageBuilder, RelationshipList, type SourcePackage } from './package';
import { WorkbookFile } from './readWorkbook';
import { StringTable } from './sharedStrings';
import { moveXml } from './structure';
import { MAIN_NS } from './styles';
import type { Table } from './tables';
import { OFFICE_THEME } from './theme';
import type { StoredImage, Workbook } from './workbook';
import { Worksheet } from './worksheet';
import { surveySheet, writeSheet, type SheetWriteContext } from './writeSheet';
import { child, element, escapeText, isElement, kids, localName, relIdOf, tag, xmlOf, XML_HEADER } from './xml';
import type { CompressionLevel } from './zip';

export interface WriteXlsxOptions {
  /** 0 stores, 1 is fast, 9 is small. Default 6. */
  compressionLevel?: CompressionLevel;
}

const SPREADSHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WORKBOOK_ORDER = [
  'fileVersion', 'fileSharing', 'workbookPr', 'workbookProtection', 'bookViews', 'sheets', 'functionGroups', 'externalReferences', 'definedNames', 'calcPr', 'oleSize',
  'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst',
];
const IMAGE_TYPES: Record<string, string> = { svg: 'image/svg+xml', emf: 'image/x-emf', wmf: 'image/x-wmf' };

/** Save as .xlsx (or .xlsm, when that is what the workbook came from). */
export function writeXlsx(workbook: Workbook, options: WriteXlsxOptions = {}): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  writeXlsxTo(workbook, (chunk) => { chunks.push(chunk); size += chunk.length; }, options);
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

/** The same, handing over the file piece by piece. */
export function writeXlsxTo(workbook: Workbook, sink: (chunk: Uint8Array) => void, { compressionLevel }: WriteXlsxOptions = {}): void {
  if (!workbook.tabs.some((tab) => tab.state === 'visible')) throw new Error('A workbook needs at least one visible worksheet');
  const file = workbook.source instanceof WorkbookFile ? workbook.source : undefined;
  const source = file?.pkg;
  if (source) openStaleSheets(workbook, source);
  const open = workbook.worksheets.filter((sheet) => sheet.opened);

  const owners = new Map(workbook.tabs.map((tab) => [tab.part, tab.id]));
  const builder = new PackageBuilder(source, (part, type, owner) => {
    if (!workbook.moves.length || !/(?:chart|chartex|pivotTable|pivotCacheDefinition|controlproperties)\+xml$/i.test(type)) return undefined;
    const before = source?.text(part) ?? '';
    const after = workbook.moves.reduce((xml, move) => moveXml(xml, owners.get(owner), move), before);
    return after === before ? undefined : after;
  });

  const bookPart = file?.part ?? 'xl/workbook.xml';
  const rels = new RelationshipList(source?.rels(bookPart) ?? []);
  const parts = new Set(workbook.tabs.map((tab) => tab.part));
  rels.drop('worksheet', (rel) => !parts.has(rel.target));
  // Excel makes these again, and calls the file damaged when they name cells without a formula.
  if (open.length || workbook.moves.length) rels.drop('calcChain');

  // The writer hands out part names as it goes, so all sheets get theirs first.
  const names = new Map<Worksheet, string>();
  const taken = new Set<string>();
  for (const sheet of workbook.worksheets) {
    let name = sheet.part;
    for (let n = 1; name === undefined; n++) {
      const free = `xl/worksheets/sheet${n}.xml`;
      if (!taken.has(free) && !source?.has(free)) name = free;
    }
    taken.add(name);
    names.set(sheet, name);
  }

  const kept = workbook.worksheets.filter((sheet) => !sheet.opened);
  const strings = new StringTable(open.length ? file?.strings : undefined, kept.length > 0);
  if (open.length && source) for (const sheet of kept) keepStrings(source.text(sheet.part as string) ?? '', strings);
  let metadata: { xml: string; record: string } | undefined;
  const context: SheetWriteContext = {
    builder, source, strings, styles: workbook.styles, date1904: workbook.properties.date1904 === true,
    dynamicRecord: () => (metadata ??= withDynamicRecord(file?.metadataPart && source?.text(file.metadataPart))).record,
    imagePart: (id) => imagePart(workbook.images[id], id, builder),
    tableId: tableNumbers(workbook, file),
  };
  let unsolved = false;
  for (const tab of workbook.tabs) {
    if (!(tab instanceof Worksheet) || !tab.opened) { builder.keep(tab.part as string); continue; }
    const survey = surveySheet(tab.opened);
    unsolved ||= survey.unsolved || (tab.opened.edited && file !== undefined);
    if (survey.dynamic) context.dynamicRecord();
    writeSheet(tab.opened, names.get(tab) as string, survey.shared, context);
  }

  if (metadata) {
    const part = file?.metadataPart ?? 'xl/metadata.xml';
    builder.put(part, `${SPREADSHEET}.sheetMetadata+xml`, metadata.xml, new RelationshipList(source?.rels(part) ?? []));
    rels.add('sheetMetadata', part);
  }
  if (!file?.stylesPart || workbook.styles.changed) {
    const part = file?.stylesPart ?? 'xl/styles.xml';
    builder.put(part, `${SPREADSHEET}.styles+xml`, workbook.styles.toXml(), new RelationshipList(source?.rels(part) ?? []));
    rels.add('styles', part);
  }
  const theme = workbook.theme ?? OFFICE_THEME;
  if (!file?.themePart || (source?.text(file.themePart) ?? '') !== theme) {
    const part = file?.themePart ?? 'xl/theme/theme1.xml';
    builder.put(part, 'application/vnd.openxmlformats-officedocument.theme+xml', theme, new RelationshipList(source?.rels(part) ?? []));
    rels.add('theme', part);
  }
  if (open.length) {
    const part = file?.stringsPart ?? 'xl/sharedStrings.xml';
    // Texts are numbered while the cells are written, so this comes after them.
    builder.put(part, `${SPREADSHEET}.sharedStrings+xml`, () => strings.toXml(file?.stringsPart && source?.text(file.stringsPart)));
    rels.add('sharedStrings', part);
  }
  dropUnusedCaches(workbook, file, rels);

  const type = source ? source.typeOf(bookPart) : `${SPREADSHEET}.sheet.main+xml`;
  builder.put(bookPart, type, workbookXml(workbook, file, rels, names, unsolved), rels);
  const root = documentParts(workbook, file, builder, open.length > 0 || workbook.moves.length > 0);
  if (!source) root.add('officeDocument', bookPart);
  builder.write(sink, compressionLevel, root);
}

/** Read the sheets that mention something renamed, moved or removed since the file was opened, so that they can follow. */
function openStaleSheets(workbook: Workbook, source: SourcePackage): void {
  for (const sheet of workbook.worksheets) {
    if (sheet.opened || sheet.movesSeen >= workbook.moves.length) continue;
    const names = new Set(workbook.moves.slice(sheet.movesSeen).map((move) => escapeText(move.sheet.replace(/'/g, "''")).toLowerCase()));
    const xml = (source.text(sheet.part as string) ?? '').toLowerCase();
    if ([...names].some((name) => xml.includes(name))) void sheet.content;
  }
}

/** Note the shared strings of a sheet that is copied as it is. */
function keepStrings(xml: string, strings: StringTable): void {
  for (const match of xml.matchAll(/<(?:[\w.-]+:)?c\s[^>]*?\bt=["']s["'][^>]*>\s*<(?:[\w.-]+:)?v>(\d+)</g)) strings.keep(Number(match[1]));
}

function imagePart(image: StoredImage | undefined, id: number, builder: PackageBuilder): string {
  if (!image) throw new Error(`The workbook has no image ${id}`);
  if (image.part) { builder.keep(image.part); return image.part; }
  const known = placed.get(builder)?.get(image);
  if (known) return known;
  const { extension, buffer, base64 } = image;
  const bytes = buffer ? new Uint8Array(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer))
    : base64 === undefined ? undefined : Uint8Array.from(atob(base64.replace(/^data:[^,]*,/, '')), (ch) => ch.charCodeAt(0));
  if (!bytes) throw new Error(`Image ${id} has no data`);
  const part = builder.freeName('xl/media/image', extension);
  builder.put(part, IMAGE_TYPES[extension] ?? `image/${extension}`, bytes);
  if (!placed.has(builder)) placed.set(builder, new Map());
  placed.get(builder)?.set(image, part);
  return part;
}
/** New pictures already in the package, so that one used twice is stored once. */
const placed = new WeakMap<PackageBuilder, Map<StoredImage, string>>();

/** Table ids are unique in a workbook, sheets that aren't open included. */
function tableNumbers(workbook: Workbook, file: WorkbookFile | undefined): (table: Table) => number {
  const known = new Map(file ? workbook.worksheets.flatMap((sheet) => sheet.part === undefined ? [] : file.tables(sheet.part).map(({ part, id }) => [part, id] as const)) : []);
  let last = Math.max(0, ...known.values());
  return (table) => (table.source && known.get(table.source.part)) ?? ++last;
}

/** Source data of pivot tables that went with their sheet goes too. */
function dropUnusedCaches(workbook: Workbook, file: WorkbookFile | undefined, rels: RelationshipList): void {
  if (!file || !workbook.moves.some((move) => move.kind === 'remove')) return;
  const { pkg } = file;
  const pivots = workbook.worksheets.flatMap((sheet) => sheet.part === undefined ? [] : pkg.targets(sheet.part, 'pivotTable'));
  const used = new Set(pivots.flatMap((pivot) => pkg.targets(pivot, 'pivotCacheDefinition')));
  rels.drop('pivotCacheDefinition', (rel) => !used.has(rel.target));
}

function workbookXml(workbook: Workbook, file: WorkbookFile | undefined, rels: RelationshipList, names: ReadonlyMap<Worksheet, string>, unsolved: boolean): string {
  const node = file?.node ?? element('workbook', { xmlns: MAIN_NS });
  const out = new Map<string, string>();
  for (const item of kids(node)) out.set(localName(item), (out.get(localName(item)) ?? '') + xmlOf(item));
  const { tabs, properties, calcProperties } = workbook;

  const settings = { ...(file ? {} : { defaultThemeVersion: '164011' }), ...child(node, 'workbookPr')?.attrs, date1904: properties.date1904 || undefined };
  if (Object.values(settings).some((value) => value !== undefined)) out.set('workbookPr', tag('workbookPr', settings));

  const firstVisible = tabs.findIndex((tab) => tab.state === 'visible');
  const views = workbook.views.length ? workbook.views : [{}];
  const before = kids(child(node, 'bookViews'), 'workbookView');
  out.set('bookViews', tag('bookViews', {}, views.map((view, i) => {
    const { x, y, width, height, firstSheet, activeTab = 0, visibility } = view;
    return tag('workbookView', {
      ...(file ? {} : { xWindow: 0, yWindow: 0, windowWidth: 28800, windowHeight: 17000 }), ...before[i]?.attrs,
      ...Object.fromEntries(Object.entries({ xWindow: x, yWindow: y, windowWidth: width, windowHeight: height }).filter(([, value]) => value !== undefined)),
      firstSheet: firstSheet && firstSheet < tabs.length ? firstSheet : undefined,
      activeTab: (tabs[activeTab]?.state === 'visible' ? activeTab : firstVisible) || undefined, visibility,
    }, before[i]?.children.map((item) => isElement(item) ? xmlOf(item) : '').join(''));
  }).join('')));

  const relPrefix = Object.keys(node.attrs).find((key) => key.startsWith('xmlns:') && node.attrs[key]?.endsWith('/officeDocument/relationships') || node.attrs[key] === OFFICE_RELS)?.slice(6) ?? 'r';
  out.set('sheets', tag('sheets', {}, tabs.map((tab) => {
    const part = tab instanceof Worksheet ? names.get(tab) as string : tab.part;
    const id = rels.items.find((rel) => rel.target === part && !rel.external)?.id ?? rels.add('worksheet', part);
    return tag('sheet', { name: tab.name, sheetId: tab.id, state: tab.state === 'visible' ? undefined : tab.state, [`${relPrefix}:id`]: id });
  }).join('')));

  const defined = [...workbook.definedNames.entries, ...workbook.worksheets.flatMap(builtInNames)]
    .filter((entry) => entry.sheetId === undefined || tabs.some((tab) => tab.id === entry.sheetId));
  out.set('definedNames', defined.length ? tag('definedNames', {}, defined.map(({ name, formula, sheetId, hidden, comment, attrs }) => tag('definedName', {
    name, comment, ...attrs, localSheetId: sheetId === undefined ? undefined : tabs.findIndex((tab) => tab.id === sheetId), hidden: hidden || undefined,
  }, escapeText(formula))).join('')) : '');

  out.set('calcPr', tag('calcPr', { calcId: 191029, ...child(node, 'calcPr')?.attrs, fullCalcOnLoad: calcProperties.fullCalcOnLoad || unsolved || undefined }));
  const caches = child(node, 'pivotCaches');
  if (caches) {
    const inner = kids(caches).filter((item) => rels.items.some((rel) => rel.id === relIdOf(item))).map(xmlOf).join('');
    out.set('pivotCaches', inner && tag('pivotCaches', caches.attrs, inner));
  }

  const inner = [...WORKBOOK_ORDER.slice(0, -1), ...[...out.keys()].filter((name) => !WORKBOOK_ORDER.includes(name)), 'extLst'].map((name) => out.get(name) ?? '').join('');
  const main = Object.values(node.attrs).find((value) => value.endsWith('/spreadsheetml/main') || value === MAIN_NS) ?? MAIN_NS;
  return XML_HEADER + tag('workbook', { ...node.attrs, xmlns: main, [`xmlns:${relPrefix}`]: node.attrs[`xmlns:${relPrefix}`] ?? OFFICE_RELS }, inner);
}

/** Print areas, repeated rows and filtered ranges, which Excel keeps as names of the sheet. */
function builtInNames(sheet: Worksheet): DefinedName[] {
  const { opened, builtInNames: known, id, name } = sheet;
  if (!opened) return known;
  const { pageSetup, autoFilter } = opened;
  const absolute = (range: string) => absoluteReference(name, decodeRange(range));
  const set = (key: string, formula: string | undefined, hidden = false): DefinedName[] => {
    const before = known.find((entry) => entry.name === key);
    return formula ? [{ ...(before ?? { name: key, sheetId: id }), formula, ...(hidden ? { hidden } : {}) }] : [];
  };
  const area = pageSetup.printArea ? pageSetup.printArea.split(/&&|,/).map(absolute).join(',') : undefined;
  const titles = [pageSetup.printTitlesColumn, pageSetup.printTitlesRow].filter((range) => range !== undefined).map(absolute).join(',');
  // An area given as a formula isn't in the page setup, so it stays as it was.
  const formulaArea = known.find((entry) => entry.name === '_xlnm.Print_Area' && !/^[^(]*$/.test(entry.formula));
  const own = ['_xlnm.Print_Area', '_xlnm.Print_Titles', '_xlnm._FilterDatabase'];
  return [
    ...known.filter((entry) => !own.includes(entry.name)),
    ...(area === undefined && formulaArea ? [formulaArea] : set('_xlnm.Print_Area', area)),
    ...set('_xlnm.Print_Titles', titles), ...set('_xlnm._FilterDatabase', autoFilter && absolute(autoFilter), true),
  ];
}

/** Author, title and the like, and the package's own list of parts. */
function documentParts(workbook: Workbook, file: WorkbookFile | undefined, builder: PackageBuilder, changed: boolean): RelationshipList {
  const source = file?.pkg;
  const root = new RelationshipList(source?.rels('') ?? []);
  const prints = propertyPrints(workbook);
  const [core, app] = [source?.targets('', 'core-properties')[0], source?.targets('', 'extended-properties')[0]];
  if (prints.core !== file?.prints.core) {
    const part = core ?? 'docProps/core.xml';
    builder.put(part, 'application/vnd.openxmlformats-package.core-properties+xml', corePropertiesXml(workbook, core && source?.text(core)));
    if (!core) root.add('http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', part);
  }
  if (prints.app !== file?.prints.app) {
    const part = app ?? 'docProps/app.xml';
    builder.put(part, 'application/vnd.openxmlformats-officedocument.extended-properties+xml', appPropertiesXml(workbook, app && source?.text(app)));
    root.add('extended-properties', part);
  }
  // A picture of what the first sheet used to look like.
  if (changed) root.drop('thumbnail');
  for (const rel of root.items) if (!rel.external && kindOf(rel) !== 'officeDocument') builder.keep(rel.target);
  return root;
}
