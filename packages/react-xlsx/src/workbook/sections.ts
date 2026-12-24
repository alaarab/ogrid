// The settings around a sheet's cells. Each entry reads one element of the
// sheet's XML into the model and writes it back, starting from the file's own
// element so that attributes with no place in the model survive.

import { contains, decodeAddress, decodeRange, encodeRange, MAX_COLUMN, MAX_ROW, parseRange } from './address';
import type { ColumnFormat } from './cells';
import type { SheetContent } from './sheetContent';
import { colorXml, readColor } from './styles';
import type { HeaderFooter, PageBreak, PageMargins, PageSetup, WorksheetProtection, WorksheetView } from './types';
import { DEFAULT_COLUMN_WIDTH_CHARS, DEFAULT_ROW_HEIGHT_PT } from './units';
import { child, decodeExcelText, element, escapeExcelText, flag, isOn, kids, number, tag, textOf, xmlOf, type XmlElement } from './xml';

export interface SectionModel {
  read(node: XmlElement, content: SheetContent): void;
  /** What the model says about this element. While it stays the same, the file's own text is saved. */
  state(content: SheetContent): unknown;
  /** @param source The element in the file, or an empty one. Returns '' when there is nothing to say. */
  write(content: SheetContent, source: XmlElement): string;
}

const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
const isEmpty = (value: object): boolean => Object.values(value).every((v) => v === undefined);
/** Attributes of the file, overruled by those of the model. */
type Attributes = Record<string, string | number | boolean | undefined>;
const merged = (source: XmlElement | undefined, attrs: Attributes): Attributes => ({ ...source?.attrs, ...attrs });

// ---- Views ------------------------------------------------------------------------

function readView(node: XmlElement): WorksheetView {
  const { attrs } = node;
  const pane = child(node, 'pane');
  const selections = kids(node, 'selection');
  const active = selections.find((item) => (item.attrs.pane ?? 'topLeft') === (pane?.attrs.activePane ?? 'topLeft')) ?? selections[selections.length - 1];
  return defined<WorksheetView>({
    state: pane ? (pane.attrs.state?.startsWith('frozen') ? 'frozen' : 'split') : 'normal',
    xSplit: number(pane?.attrs.xSplit), ySplit: number(pane?.attrs.ySplit),
    topLeftCell: pane ? pane.attrs.topLeftCell : attrs.topLeftCell,
    activePane: pane?.attrs.activePane as WorksheetView['activePane'],
    activeCell: active?.attrs.activeCell,
    selection: active?.attrs.sqref === active?.attrs.activeCell ? undefined : active?.attrs.sqref,
    workbookViewId: number(attrs.workbookViewId),
    rightToLeft: flag(attrs.rightToLeft), tabSelected: flag(attrs.tabSelected), showRuler: flag(attrs.showRuler),
    showRowColHeaders: flag(attrs.showRowColHeaders), showGridLines: flag(attrs.showGridLines), showZeros: flag(attrs.showZeros),
    zoomScale: number(attrs.zoomScale), zoomScaleNormal: number(attrs.zoomScaleNormal),
    style: attrs.view === 'pageBreakPreview' || attrs.view === 'pageLayout' ? attrs.view : undefined,
  });
}

function viewXml(view: WorksheetView, source: XmlElement | undefined): string {
  const { state, xSplit = 0, ySplit = 0 } = view;
  const divided = (state === 'frozen' || state === 'split') && (xSplit > 0 || ySplit > 0);
  const base: Attributes = merged(source, {
    rightToLeft: view.rightToLeft, tabSelected: view.tabSelected, showRuler: view.showRuler, showRowColHeaders: view.showRowColHeaders,
    showGridLines: view.showGridLines, showZeros: view.showZeros, zoomScale: view.zoomScale, zoomScaleNormal: view.zoomScaleNormal, view: view.style,
    topLeftCell: divided ? source?.attrs.topLeftCell : view.topLeftCell, workbookViewId: view.workbookViewId ?? 0,
  });
  const { activeCell, selection } = view;
  // Excel reports a damaged file when the active cell isn't among the selected ones.
  const selected = activeCell && selection?.split(' ').some((part) => { const { row, col } = decodeAddress(activeCell); return contains(decodeRange(part), row, col); }) ? selection : activeCell;
  if (!divided) return tag('sheetView', base, activeCell ? tag('selection', { activeCell, sqref: selected }) : '');
  const activePane = view.activePane ?? (xSplit && ySplit ? 'bottomRight' : xSplit ? 'topRight' : 'bottomLeft');
  const frozen = state === 'frozen';
  // The first cell that scrolls; Excel needs it to know what the panes show.
  const corner = view.topLeftCell ?? (frozen ? encodeRange({ top: ySplit + 1, bottom: ySplit + 1, left: xSplit + 1, right: xSplit + 1 }) : undefined);
  const pane = tag('pane', { xSplit: xSplit || undefined, ySplit: ySplit || undefined, topLeftCell: corner, activePane, state: frozen ? 'frozen' : undefined });
  const panes = [...(xSplit ? ['topRight'] : []), ...(ySplit ? ['bottomLeft'] : []), ...(xSplit && ySplit ? ['bottomRight'] : [])];
  return tag('sheetView', base, pane + panes.map((name) => {
    const active = name === activePane;
    return tag('selection', { pane: name, activeCell: active ? activeCell : undefined, sqref: active ? selected : undefined });
  }).join(''));
}

// ---- Columns -------------------------------------------------------------------------

function readColumns(node: XmlElement, content: SheetContent): void {
  const runs = kids(node, 'col').map(({ attrs }) => ({
    min: Number(attrs.min), max: Math.min(MAX_COLUMN, Number(attrs.max)),
    ...defined<ColumnFormat>({
      width: number(attrs.width), styleId: number(attrs.style), hidden: flag(attrs.hidden), outlineLevel: number(attrs.outlineLevel),
      collapsed: flag(attrs.collapsed), custom: flag(attrs.customWidth), bestFit: flag(attrs.bestFit),
    }),
  }));
  content.columns.runs = runs.filter(({ min, max }) => min >= 1 && max >= min).sort((a, b) => a.min - b.min);
}

function columnsXml({ columns, properties }: SheetContent): string {
  const inner = columns.runs.map(({ min, max, width, styleId, hidden, outlineLevel, collapsed, custom, bestFit }) => {
    if (width === undefined && !styleId && !hidden && !outlineLevel && !collapsed) return '';
    return tag('col', {
      min, max, width: width ?? properties.defaultColWidth ?? DEFAULT_COLUMN_WIDTH_CHARS, style: styleId || undefined, hidden: hidden || undefined,
      bestFit: bestFit || undefined, customWidth: custom || undefined, outlineLevel: outlineLevel || undefined, collapsed: collapsed || undefined,
    });
  }).join('');
  return inner && tag('cols', {}, inner);
}

const deepestRow = ({ rows }: SheetContent) => rows.list().reduce((deepest, row) => Math.max(deepest, row.outlineLevel), 0);
const deepestColumn = ({ columns }: SheetContent) => columns.runs.reduce((deepest, run) => Math.max(deepest, run.outlineLevel ?? 0), 0);

// ---- Protection -------------------------------------------------------------------------

/** What people may do unless told otherwise. The file says "1" for "not allowed". */
const FREE = ['selectLockedCells', 'selectUnlockedCells', 'objects', 'scenarios'] as const;
/** What they may not do unless told otherwise. The file says "0" for "allowed". */
const LOCKED = ['formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertRows', 'insertHyperlinks', 'deleteColumns', 'deleteRows', 'sort', 'autoFilter', 'pivotTables'] as const;

function readProtection({ attrs }: XmlElement): WorksheetProtection {
  return defined<WorksheetProtection>({
    sheet: flag(attrs.sheet),
    ...Object.fromEntries(FREE.map((key) => [key, isOn(attrs[key]) ? false : undefined])),
    ...Object.fromEntries(LOCKED.map((key) => [key, attrs[key] !== undefined && !isOn(attrs[key]) ? true : undefined])),
    algorithmName: attrs.algorithmName, hashValue: attrs.hashValue, saltValue: attrs.saltValue, spinCount: number(attrs.spinCount), password: attrs.password,
  });
}

function protectionXml(protection: WorksheetProtection): string {
  const { sheet, algorithmName, hashValue, saltValue, spinCount, password } = protection;
  return tag('sheetProtection', {
    ...(algorithmName ? { algorithmName, hashValue, saltValue, spinCount } : {}), password, sheet,
    ...Object.fromEntries(FREE.map((key) => [key, protection[key] === false ? true : undefined])),
    ...Object.fromEntries(LOCKED.map((key) => [key, protection[key] ? false : undefined])),
  });
}

// ---- Printing -----------------------------------------------------------------------------

/** What Excel uses for "Normal" margins, in inches. */
const DEFAULT_MARGINS: PageMargins = { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };
const SETUP_FLAGS = ['usePrinterDefaults', 'blackAndWhite', 'draft', 'useFirstPageNumber'] as const;
const SETUP_NUMBERS = ['paperSize', 'scale', 'firstPageNumber', 'fitToWidth', 'fitToHeight', 'horizontalDpi', 'verticalDpi', 'copies'] as const;
const SETUP_WORDS = ['pageOrder', 'orientation', 'cellComments', 'errors'] as const;
const HEADER_FLAGS = ['differentOddEven', 'differentFirst', 'scaleWithDoc', 'alignWithMargins'] as const;
const HEADER_TEXTS = ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter'] as const;

const pick = <T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> => Object.fromEntries(keys.map((key) => [key, from[key]])) as Pick<T, K>;

const readBreaks = (node: XmlElement): PageBreak[] => kids(node, 'brk').map(({ attrs }) => defined({ id: Number(attrs.id), min: number(attrs.min), max: number(attrs.max), man: number(attrs.man) }));
function breaksXml(name: string, breaks: PageBreak[], max: number): string {
  if (!breaks.length) return '';
  const list = [...breaks].sort((a, b) => a.id - b.id);
  return tag(name, { count: list.length, manualBreakCount: list.filter((item) => item.man !== 0).length },
    list.map((item) => tag('brk', { id: item.id, min: item.min || undefined, max: item.max ?? max, man: item.man ?? 1 })).join(''));
}

/** Elements that need nothing but the sheet itself. Those with relationships or styles are in the reader and writer. */
export const SECTIONS: Readonly<Record<string, SectionModel>> = {
  sheetPr: {
    read(node, content) {
      const outline = child(node, 'outlinePr');
      Object.assign(content.properties, defined({
        tabColor: readColor(child(node, 'tabColor')),
        outlineProperties: outline && defined({ summaryBelow: flag(outline.attrs.summaryBelow), summaryRight: flag(outline.attrs.summaryRight) }),
      }));
      const fitToPage = flag(child(node, 'pageSetUpPr')?.attrs.fitToPage);
      if (fitToPage !== undefined) content.pageSetup.fitToPage = fitToPage;
    },
    state: ({ properties, pageSetup }) => [properties.tabColor, properties.outlineProperties, pageSetup.fitToPage],
    write({ properties, pageSetup }, source) {
      const { tabColor, outlineProperties } = properties;
      const outline = merged(child(source, 'outlinePr'), { ...outlineProperties });
      const page = merged(child(source, 'pageSetUpPr'), { fitToPage: pageSetup.fitToPage || undefined });
      const inner = colorXml('tabColor', tabColor) + (isEmpty(outline) ? '' : tag('outlinePr', outline)) + (isEmpty(page) ? '' : tag('pageSetUpPr', page));
      return inner || Object.keys(source.attrs).length ? tag('sheetPr', source.attrs, inner) : '';
    },
  },
  sheetViews: {
    read(node, content) { content.views = kids(node, 'sheetView').map(readView); },
    state: ({ views }) => views,
    write({ views }, source) {
      const before = kids(source, 'sheetView');
      return views.length ? tag('sheetViews', {}, views.map((view, i) => viewXml(view, before[i])).join('')) : '';
    },
  },
  sheetFormatPr: {
    read({ attrs }, content) {
      Object.assign(content.properties, defined({
        defaultRowHeight: number(attrs.defaultRowHeight), defaultColWidth: number(attrs.defaultColWidth), zeroHeight: flag(attrs.zeroHeight),
        dyDescent: number(attrs['x14ac:dyDescent']), outlineLevelRow: number(attrs.outlineLevelRow), outlineLevelCol: number(attrs.outlineLevelCol),
      }));
    },
    state: (content) => {
      const { defaultRowHeight, defaultColWidth, zeroHeight } = content.properties;
      return [defaultRowHeight, defaultColWidth, zeroHeight, deepestRow(content), deepestColumn(content)];
    },
    write(content, source) {
      const { defaultRowHeight, defaultColWidth, zeroHeight } = content.properties;
      return tag('sheetFormatPr', merged(source, {
        defaultRowHeight: defaultRowHeight ?? DEFAULT_ROW_HEIGHT_PT, defaultColWidth, zeroHeight: zeroHeight || undefined,
        // Without this Excel ignores a default height of someone's own.
        customHeight: source.attrs.customHeight ?? (defaultRowHeight !== undefined && defaultRowHeight !== (number(source.attrs.defaultRowHeight) ?? DEFAULT_ROW_HEIGHT_PT) ? true : undefined),
        // The gutter with the +/- buttons is as wide as the deepest group.
        outlineLevelRow: deepestRow(content) || undefined, outlineLevelCol: deepestColumn(content) || undefined,
      }));
    },
  },
  cols: { read: readColumns, state: ({ columns }) => columns.runs, write: columnsXml },
  sheetProtection: {
    read(node, content) { content.protection = readProtection(node); },
    state: ({ protection }) => protection,
    write: ({ protection }) => protection ? protectionXml(protection) : '',
  },
  autoFilter: {
    read(node, content) {
      content.autoFilter = node.attrs.ref;
      content.filterNode = node;
    },
    state: ({ autoFilter, filterNode }) => [autoFilter, filterNode && xmlOf(filterNode)],
    write: ({ autoFilter, filterNode }) => autoFilter ? xmlOf({ ...(filterNode ?? element('autoFilter')), attrs: { ...filterNode?.attrs, ref: autoFilter } }) : '',
  },
  mergeCells: {
    read(node, content) {
      content.merges.replace(kids(node, 'mergeCell').flatMap(({ attrs }) => {
        const range = parseRange(attrs.ref ?? '');
        return range && (range.top !== range.bottom || range.left !== range.right) ? [range] : [];
      }));
    },
    state: () => undefined,
    write: ({ merges }) => merges.size ? tag('mergeCells', { count: merges.size }, merges.list.map((range) => `<mergeCell ref="${encodeRange(range)}"/>`).join('')) : '',
  },
  printOptions: {
    read({ attrs }, { pageSetup }) {
      Object.assign(pageSetup, defined({
        showRowColHeaders: flag(attrs.headings), showGridLines: flag(attrs.gridLines), horizontalCentered: flag(attrs.horizontalCentered), verticalCentered: flag(attrs.verticalCentered),
      }));
    },
    state: ({ pageSetup }) => pick(pageSetup, ['showRowColHeaders', 'showGridLines', 'horizontalCentered', 'verticalCentered']),
    write({ pageSetup: { showRowColHeaders, showGridLines, horizontalCentered, verticalCentered } }, source) {
      const attrs = merged(source, {
        headings: showRowColHeaders || undefined, gridLines: showGridLines || undefined, horizontalCentered: horizontalCentered || undefined, verticalCentered: verticalCentered || undefined,
      });
      return isEmpty(attrs) ? '' : tag('printOptions', attrs);
    },
  },
  pageMargins: {
    read({ attrs }, { pageSetup }) {
      const side = (name: string) => number(attrs[name]) ?? 0;
      pageSetup.margins = { left: side('left'), right: side('right'), top: side('top'), bottom: side('bottom'), header: side('header'), footer: side('footer') };
    },
    state: ({ pageSetup }) => pageSetup.margins,
    write: ({ pageSetup: { margins } }) => margins ? tag('pageMargins', { ...DEFAULT_MARGINS, ...defined<Partial<PageMargins>>(margins) }) : '',
  },
  pageSetup: {
    read({ attrs }, { pageSetup }) {
      Object.assign(pageSetup, defined({
        ...Object.fromEntries(SETUP_NUMBERS.map((key) => [key, number(attrs[key])])),
        ...Object.fromEntries(SETUP_FLAGS.map((key) => [key, flag(attrs[key])])),
        ...Object.fromEntries(SETUP_WORDS.map((key) => [key, attrs[key]])),
      }) as PageSetup);
    },
    state: ({ pageSetup }) => pick(pageSetup, [...SETUP_NUMBERS, ...SETUP_FLAGS, ...SETUP_WORDS]),
    write({ pageSetup }, source) {
      const attrs = merged(source, {
        ...pick(pageSetup, [...SETUP_NUMBERS, ...SETUP_FLAGS, ...SETUP_WORDS]),
        // Excel only looks at the number with this flag set.
        useFirstPageNumber: pageSetup.useFirstPageNumber ?? (pageSetup.firstPageNumber === undefined ? undefined : true),
      });
      return isEmpty(attrs) ? '' : tag('pageSetup', attrs);
    },
  },
  headerFooter: {
    read(node, content) {
      content.headerFooter = defined({
        ...Object.fromEntries(HEADER_FLAGS.map((key) => [key, flag(node.attrs[key])])),
        ...Object.fromEntries(HEADER_TEXTS.map((key) => { const item = child(node, key); return [key, (item && decodeExcelText(textOf(item))) || undefined]; })),
      }) as HeaderFooter;
    },
    state: ({ headerFooter }) => headerFooter,
    write({ headerFooter }) {
      const inner = HEADER_TEXTS.map((key) => headerFooter[key] ? `<${key}>${escapeExcelText(headerFooter[key])}</${key}>` : '').join('');
      const attrs = pick(headerFooter, HEADER_FLAGS);
      return inner || !isEmpty(attrs) ? tag('headerFooter', attrs, inner) : '';
    },
  },
  rowBreaks: {
    read(node, content) { content.rowBreaks = readBreaks(node); },
    state: ({ rowBreaks }) => rowBreaks,
    write: ({ rowBreaks }) => breaksXml('rowBreaks', rowBreaks, MAX_COLUMN - 1),
  },
  colBreaks: {
    read(node, content) { content.columnBreaks = readBreaks(node); },
    state: ({ columnBreaks }) => columnBreaks,
    write: ({ columnBreaks }) => breaksXml('colBreaks', columnBreaks, MAX_ROW - 1),
  },
};

/** The order Excel insists on for what is inside a sheet. */
export const SECTION_ORDER = [
  'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState',
  'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr', 'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup',
  'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture',
  'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst',
];
