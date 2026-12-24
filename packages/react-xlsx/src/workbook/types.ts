// The shapes a workbook is made of. Styles are values: read one, spread it
// into a new object, assign it back. They are shared between cells and frozen.

export type ColorValue = {
  readonly argb?: string;
  readonly theme?: number;
  readonly tint?: number;
  readonly indexed?: number;
  readonly auto?: boolean;
};

export interface Font {
  readonly name?: string;
  readonly size?: number;
  readonly family?: number;
  readonly scheme?: 'minor' | 'major' | 'none';
  readonly charset?: number;
  readonly color?: ColorValue;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean | 'none' | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting';
  readonly vertAlign?: 'superscript' | 'subscript' | 'baseline';
  readonly strike?: boolean;
  readonly outline?: boolean;
  readonly shadow?: boolean;
  readonly condense?: boolean;
  readonly extend?: boolean;
}

export type BorderStyle =
  | 'thin' | 'dotted' | 'hair' | 'medium' | 'double' | 'thick' | 'dashed' | 'dashDot'
  | 'dashDotDot' | 'slantDashDot' | 'mediumDashed' | 'mediumDashDotDot' | 'mediumDashDot';
export interface Border { readonly style?: BorderStyle; readonly color?: ColorValue }
export interface DiagonalBorder extends Border { readonly up?: boolean; readonly down?: boolean }
export interface Borders {
  readonly top?: Border;
  readonly left?: Border;
  readonly bottom?: Border;
  readonly right?: Border;
  readonly diagonal?: DiagonalBorder;
  /** Inside lines of a conditional format or table style. */
  readonly vertical?: Border;
  readonly horizontal?: Border;
}

export interface Alignment {
  readonly horizontal?: 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed';
  readonly vertical?: 'top' | 'middle' | 'bottom' | 'distributed' | 'justify';
  readonly wrapText?: boolean;
  readonly shrinkToFit?: boolean;
  readonly indent?: number;
  readonly relativeIndent?: number;
  readonly justifyLastLine?: boolean;
  readonly readingOrder?: 'ltr' | 'rtl';
  /** Degrees, -90 to 90, or stacked letters. */
  readonly textRotation?: number | 'vertical';
}

export interface Protection { readonly locked?: boolean; readonly hidden?: boolean }

export type FillPattern =
  | 'none' | 'solid' | 'darkGray' | 'mediumGray' | 'lightGray' | 'gray125' | 'gray0625'
  | 'darkHorizontal' | 'darkVertical' | 'darkDown' | 'darkUp' | 'darkGrid' | 'darkTrellis'
  | 'lightHorizontal' | 'lightVertical' | 'lightDown' | 'lightUp' | 'lightGrid' | 'lightTrellis';
export interface PatternFill {
  readonly type: 'pattern';
  readonly pattern: FillPattern;
  readonly fgColor?: ColorValue;
  readonly bgColor?: ColorValue;
}
export interface GradientStop { readonly position: number; readonly color: ColorValue }
export interface AngleGradientFill {
  readonly type: 'gradient';
  readonly gradient: 'angle';
  readonly degree: number;
  readonly stops: readonly GradientStop[];
}
export interface PathGradientFill {
  readonly type: 'gradient';
  readonly gradient: 'path';
  readonly center: { readonly left: number; readonly top: number; readonly right?: number; readonly bottom?: number };
  readonly stops: readonly GradientStop[];
}
export type Fill = PatternFill | AngleGradientFill | PathGradientFill;

export interface CellStyle {
  readonly numFmt?: string;
  readonly font?: Font;
  readonly fill?: Fill;
  readonly border?: Borders;
  readonly alignment?: Alignment;
  readonly protection?: Protection;
  /** The workbook's named style this look is based on, e.g. "Currency". */
  readonly namedStyle?: string;
  /** The value was typed with a leading apostrophe to keep it text. */
  readonly quotePrefix?: boolean;
}

export type ErrorCode =
  | '#N/A' | '#REF!' | '#NAME?' | '#DIV/0!' | '#NULL!' | '#VALUE!' | '#NUM!'
  | '#SPILL!' | '#CALC!' | '#FIELD!' | '#BLOCKED!' | '#CONNECT!' | '#UNKNOWN!' | '#BUSY!' | '#GETTING_DATA';
export const ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  '#N/A', '#REF!', '#NAME?', '#DIV/0!', '#NULL!', '#VALUE!', '#NUM!', '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#CONNECT!', '#UNKNOWN!', '#BUSY!', '#GETTING_DATA',
]);
export interface CellErrorValue { error: ErrorCode }
export interface RichTextRun { text: string; font?: Font }
export interface CellRichTextValue { richText: RichTextRun[] }
export type FormulaResult = number | string | boolean | Date | CellErrorValue;
export interface CellFormulaValue {
  formula: string;
  result?: FormulaResult;
  /** `array`: the formula fills `ref`. `shared`: the formula is repeated over `ref`, moved to each cell. */
  shareType?: 'array' | 'shared';
  ref?: string;
  /** An array formula that spills by itself, as in Excel 365, rather than one entered with Ctrl+Shift+Enter. */
  dynamic?: boolean;
}
/** A cell that repeats the shared formula of another. `formula` is that formula as seen from this cell. */
export interface CellSharedFormulaValue {
  sharedFormula: string;
  formula?: string;
  result?: FormulaResult;
}
/** Text with a link. Assign it to set both; read a cell's link back from `cell.hyperlink`. */
export interface CellHyperlinkValue { text: string | CellRichTextValue; hyperlink: string; tooltip?: string }

/** What `cell.value` returns. */
export type CellValue =
  | null | number | string | boolean | Date
  | CellErrorValue | CellRichTextValue | CellFormulaValue | CellSharedFormulaValue;
/** What `cell.value` accepts. */
export type CellInput = CellValue | CellHyperlinkValue | undefined;

export const ValueType = {
  Null: 0,
  Merge: 1,
  Number: 2,
  String: 3,
  Date: 4,
  Formula: 6,
  RichText: 8,
  Boolean: 9,
  Error: 10,
} as const;
export type ValueType = (typeof ValueType)[keyof typeof ValueType];

export interface CellNote {
  texts: RichTextRun[];
  author?: string;
  margins?: { insetmode?: 'auto' | 'custom'; inset?: number[] };
  protection?: { locked?: 'True' | 'False'; lockText?: 'True' | 'False' };
  /** How the box follows its cells. */
  editAs?: 'twoCells' | 'oneCells' | 'absolute';
  visible?: boolean;
  /** Box size in points. */
  width?: number;
  height?: number;
}

export type DataValidationType = 'any' | 'list' | 'whole' | 'decimal' | 'date' | 'time' | 'textLength' | 'custom';
export type DataValidationOperator =
  | 'between' | 'notBetween' | 'equal' | 'notEqual' | 'greaterThan' | 'lessThan' | 'greaterThanOrEqual' | 'lessThanOrEqual';
export interface DataValidation {
  type: DataValidationType;
  /** Bounds (dates as `Date`), or the source of a list. Formulas are written for the first cell of the rule's range. */
  formulae?: Array<string | number | Date>;
  operator?: DataValidationOperator;
  allowBlank?: boolean;
  /** Hide the dropdown arrow of a list. The odd name and sense are Excel's. */
  showDropDown?: boolean;
  showInputMessage?: boolean;
  promptTitle?: string;
  prompt?: string;
  showErrorMessage?: boolean;
  errorStyle?: 'stop' | 'warning' | 'information';
  errorTitle?: string;
  error?: string;
  imeMode?: string;
}

export interface ConditionalValue {
  type: 'percentile' | 'percent' | 'num' | 'min' | 'max' | 'formula' | 'autoMin' | 'autoMax';
  value?: number | string;
  /** Icon sets: false makes the threshold strict (>, not >=). */
  gte?: boolean;
}
export interface ConditionalFormattingRule {
  type: 'expression' | 'cellIs' | 'top10' | 'aboveAverage' | 'colorScale' | 'iconSet' | 'containsText' | 'timePeriod' | 'dataBar'
    | 'duplicateValues' | 'uniqueValues' | 'beginsWith' | 'endsWith' | 'notContainsText';
  priority?: number;
  stopIfTrue?: boolean;
  style?: CellStyle;
  formulae?: Array<string | number>;
  operator?: string;
  text?: string;
  timePeriod?: string;
  rank?: number;
  percent?: boolean;
  bottom?: boolean;
  aboveAverage?: boolean;
  equalAverage?: boolean;
  stdDev?: number;
  cfvo?: ConditionalValue[];
  color?: ColorValue | ColorValue[];
  iconSet?: string;
  /** Icon sets with hand-picked icons. */
  custom?: boolean;
  icons?: Array<{ iconSet: string; iconId: number }>;
  reverse?: boolean;
  showValue?: boolean;
  gradient?: boolean;
  minLength?: number;
  maxLength?: number;
  border?: boolean;
  borderColor?: ColorValue;
  negativeFillColor?: ColorValue;
  negativeBorderColor?: ColorValue;
  axisColor?: ColorValue;
  negativeBarColorSameAsPositive?: boolean;
  negativeBarBorderColorSameAsPositive?: boolean;
  axisPosition?: 'auto' | 'middle' | 'automatic' | 'none';
  direction?: 'context' | 'leftToRight' | 'rightToLeft';
  /** Written only in Excel 2010's extension block, e.g. because it refers to another sheet. */
  extended?: boolean;
}
export interface ConditionalFormatting { ref: string; rules: ConditionalFormattingRule[]; pivot?: boolean }

export type WorksheetState = 'visible' | 'hidden' | 'veryHidden';
export interface WorksheetProperties {
  tabColor?: ColorValue;
  defaultRowHeight?: number;
  defaultColWidth?: number;
  dyDescent?: number;
  outlineLevelRow?: number;
  outlineLevelCol?: number;
  outlineProperties?: { summaryBelow?: boolean; summaryRight?: boolean };
  /** Rows without content are hidden. */
  zeroHeight?: boolean;
}
export interface PageMargins { left: number; right: number; top: number; bottom: number; header: number; footer: number }
export interface PageSetup {
  margins?: PageMargins;
  orientation?: 'default' | 'portrait' | 'landscape';
  paperSize?: number;
  scale?: number;
  fitToPage?: boolean;
  fitToWidth?: number;
  fitToHeight?: number;
  pageOrder?: 'downThenOver' | 'overThenDown';
  blackAndWhite?: boolean;
  draft?: boolean;
  cellComments?: 'none' | 'atEnd' | 'asDisplayed';
  errors?: 'displayed' | 'dash' | 'blank' | 'NA';
  firstPageNumber?: number;
  useFirstPageNumber?: boolean;
  horizontalDpi?: number;
  verticalDpi?: number;
  usePrinterDefaults?: boolean;
  copies?: number;
  showRowColHeaders?: boolean;
  showGridLines?: boolean;
  horizontalCentered?: boolean;
  verticalCentered?: boolean;
  /** `A1:G20`, or several ranges joined with `&&`. */
  printArea?: string;
  /** Rows repeated at the top of every page, e.g. `1:3`. */
  printTitlesRow?: string;
  /** Columns repeated at the left of every page, e.g. `A:B`. */
  printTitlesColumn?: string;
}
export interface HeaderFooter {
  differentFirst?: boolean;
  differentOddEven?: boolean;
  scaleWithDoc?: boolean;
  alignWithMargins?: boolean;
  oddHeader?: string;
  oddFooter?: string;
  evenHeader?: string;
  evenFooter?: string;
  firstHeader?: string;
  firstFooter?: string;
}
export interface WorksheetView {
  state?: 'normal' | 'frozen' | 'split';
  xSplit?: number;
  ySplit?: number;
  topLeftCell?: string;
  activePane?: 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
  activeCell?: string;
  /** Selected cells, when there are more than the active one: `B4:C5 E7`. */
  selection?: string;
  workbookViewId?: number;
  rightToLeft?: boolean;
  tabSelected?: boolean;
  showRuler?: boolean;
  showRowColHeaders?: boolean;
  showGridLines?: boolean;
  showZeros?: boolean;
  zoomScale?: number;
  zoomScaleNormal?: number;
  style?: 'pageBreakPreview' | 'pageLayout';
}
export interface PageBreak { id: number; min?: number; max?: number; man?: number }

/** What people may still do on a protected sheet. */
export interface WorksheetProtectionOptions {
  selectLockedCells?: boolean;
  selectUnlockedCells?: boolean;
  formatCells?: boolean;
  formatColumns?: boolean;
  formatRows?: boolean;
  insertColumns?: boolean;
  insertRows?: boolean;
  insertHyperlinks?: boolean;
  deleteColumns?: boolean;
  deleteRows?: boolean;
  sort?: boolean;
  autoFilter?: boolean;
  pivotTables?: boolean;
  objects?: boolean;
  scenarios?: boolean;
  spinCount?: number;
}
export interface WorksheetProtection extends WorksheetProtectionOptions {
  sheet?: boolean;
  algorithmName?: string;
  hashValue?: string;
  saltValue?: string;
  /** The 16-bit hash of Excel 2010 and earlier. */
  password?: string;
}

export interface WorkbookView {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  firstSheet?: number;
  activeTab?: number;
  visibility?: 'visible' | 'hidden' | 'veryHidden';
}

export type ImageExtension = 'png' | 'jpeg' | 'gif' | 'svg' | 'webp' | 'bmp' | 'tiff' | 'emf' | 'wmf';
export interface WorkbookImage {
  extension: ImageExtension;
  /** The file's bytes. */
  buffer?: Uint8Array | ArrayBuffer;
  /** Instead of `buffer`: base64, with or without a `data:` prefix. */
  base64?: string;
}
/** A point on the sheet: zero-based column and row, with the part of a cell after the decimal point. */
export interface ImageAnchor {
  col: number;
  row: number;
}
export interface ImageRange {
  tl: ImageAnchor;
  br?: ImageAnchor;
  /** Size in pixels, instead of `br`. */
  ext?: { width: number; height: number };
  editAs?: 'twoCell' | 'oneCell' | 'absolute';
  hyperlinks?: { hyperlink: string; tooltip?: string };
  name?: string;
  description?: string;
}
export interface WorksheetImage { imageId: number; range: ImageRange }

export type TotalsRowFunction = 'none' | 'average' | 'countNums' | 'count' | 'max' | 'min' | 'stdDev' | 'var' | 'sum' | 'custom';
export interface TableColumn {
  name: string;
  filterButton?: boolean;
  totalsRowLabel?: string;
  totalsRowFunction?: TotalsRowFunction;
  totalsRowFormula?: string;
  totalsRowResult?: FormulaResult;
  /** Formula that fills the column. */
  formula?: string;
  style?: CellStyle;
}
export interface TableStyle {
  theme?: string | null;
  showFirstColumn?: boolean;
  showLastColumn?: boolean;
  showRowStripes?: boolean;
  showColumnStripes?: boolean;
}

/** Freeze a value and everything in it. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) freeze(inner);
  }
  return value;
}
