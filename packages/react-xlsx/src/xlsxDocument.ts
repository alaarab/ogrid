// An editable view of a workbook: the grid state of every sheet the user has
// opened (values, styles, merges, column widths), one undo history covering all
// of it, and export back to .xlsx.
//
// Export starts from a copy of the workbook and writes back only what changed.
// Everything the grid has no place for (rich text, links, print setup, charts,
// sheets the user never opened, header rows) stays as the file has it.

import { UndoRedoStack, triggerBlobDownload, columnLetterToIndex, indexToColumnLetter, type ICellNote, type IColumnDef, type IDataValidationRule, type RowId, type ISpillRange } from '@alaarab/ogrid-core';
import { createBuiltInFunctions, FormulaError, parseRange, tokenize, type IGridDataAccessor, type IRecalcResult, type StructureAxis } from '@alaarab/ogrid-core/formula';
import { applyBorderSides, applyStyleEdit, borderSidesForCell, styleHas, type BorderOptions, type StyleEdit, type XlsxCellStyle } from './cellStyles';
import { readSheetNotes, writeSheetNotes } from './cellNotes';
import { cellInput, formulaResult, gridValue, isFormulaText } from './cellValues';
import { writeDataValidations } from './dataValidation';
import { rebaseFormulaRows } from './formulaReferences';
import type { IMergedCell, XlsxSelection } from './gridAdapter';
import { cellKey, mapSheet, sheetToGridData, type SheetGridData, type SheetRow, type SheetToGridDataOptions } from './sheetMapper';
import { saveXlsx, type Cell, type Workbook, type Worksheet, type WorksheetView } from './workbook';
import { contains, encodeAddress, encodeRange, MAX_COLUMN, MAX_ROW, parseRanges, type Range } from './workbook/address';
import { FormulaValue } from './workbook/cells';
import { isFormula } from './workbook/formulaSyntax';
import { RangeIndex } from './workbook/rangeIndex';
import { runInTurns, runThrough, type Steps } from './workbook/steps';
import { pxToColumnWidth } from './workbook/units';
import { fittingName } from './workbook/writeWorkbook';

type Op =
  | { t: 'cell'; rowId: number; columnId: string; before: unknown; after: unknown }
  | { t: 'style'; key: string; before: XlsxCellStyle | undefined; after: XlsxCellStyle | undefined }
  | { t: 'merges'; before: IMergedCell[]; after: IMergedCell[] }
  | { t: 'notes'; before: ICellNote[]; after: ICellNote[] }
  | { t: 'validations'; before: IDataValidationRule<SheetRow>[]; after: IDataValidationRule<SheetRow>[] }
  | ResultChanges
  | { t: 'structure'; step: StructureStep };

/** What an edit did to formula results. The grid adds to it as it recalculates. */
interface ResultChanges {
  t: 'results';
  /** By cellKey. Undefined where there was no result. */
  cells: Map<string, { before: unknown; after: unknown }>;
  before: ISpillRange[];
  after: ISpillRange[];
}

interface HistoryEntry { sheetName: string; op: Op }

/** Rows or columns inserted, or deleted when `count` is negative. */
interface StructureStep {
  sheetName: string;
  axis: StructureAxis;
  index: number;
  count: number;
  /** 1 for the first one done to a workbook, and so on. */
  number: number;
  before: DocumentSnapshot;
  /** The sheets right after it. Later steps of the history refer to their lists. */
  after: Map<string, SheetEdits>;
}

/** The document before a structure edit. Most have no workbook: it comes from doing the step before once more. */
interface DocumentSnapshot {
  /** The step that made the workbook. None for the one that was opened. */
  from: StructureStep | undefined;
  workbook: Workbook | undefined;
  sheets: Map<string, SheetEdits>;
  extents: Map<string, { rowCount: number; columnCount: number }>;
}

/** What was edited on a sheet since it was opened. Opening it again and adding this gives the same state. */
interface SheetEdits {
  headerPromoted: boolean;
  /** Lists of the sheet as it was opened. An edit shows in that a list isn't the same one any more. */
  opened: { merges: IMergedCell[]; dataValidations: IDataValidationRule<SheetRow>[] };
  whole: Pick<MutableSheetState, 'merges' | 'frozen' | 'freezeEdited' | 'dataValidations' | 'notes' | 'initialNotes' | 'columnWidths' | 'rowHeights' | 'spillRanges'>;
  /** Only what differs. Undefined for what is gone. */
  rows: Map<number, SheetRow>;
  styles: Map<string, XlsxCellStyle | undefined>;
  results: Map<string, unknown>;
}

/** One sheet's live grid state. Read-only for consumers; change it through the document. */
export interface XlsxSheetState {
  readonly name: string;
  /** The mapping the sheet was opened with (columns, initial rows, formatting as read). */
  readonly source: SheetGridData;
  /** Current rows. Formula cells hold their formula text ("=SUM(A1:A3)"). */
  readonly rows: SheetRow[];
  /** Current per-cell styles by cellKey(rowId, columnId). */
  readonly styles: ReadonlyMap<string, XlsxCellStyle>;
  /** Current merged blocks. */
  readonly merges: IMergedCell[];
  /** Current frozen panes (data rows below the header, leading columns). */
  readonly frozen: { rows: number; columns: number };
  /** Current cell notes (Excel notes on loaded data cells). */
  readonly notes: ICellNote[];
  readonly dataValidations: IDataValidationRule<SheetRow>[];
  /** Current column widths in Excel character units (explicit ones only). */
  readonly columnWidths: Readonly<Record<string, number>>;
  /** Current row heights in points by row id (explicit ones only). */
  readonly rowHeights: ReadonlyMap<number, number>;
  /**
   * Latest results of formulas, and the values they spilled into other cells,
   * by cellKey. Null where a formula no longer spills.
   */
  readonly formulaResults: ReadonlyMap<string, unknown>;
  /** The grid's columns, rebuilt after structural edits. */
  readonly columns: IColumnDef<SheetRow>[];
}

interface MutableSheetState {
  name: string;
  source: SheetGridData;
  /** Sheet rows above the first data row: 1 when the first row became the column names. */
  offset: number;
  initialRows: SheetRow[];
  /** A row's id is its place in here. */
  rows: SheetRow[];
  styles: Map<string, XlsxCellStyle>;
  merges: IMergedCell[];
  frozen: { rows: number; columns: number };
  freezeEdited: boolean;
  dataValidations: IDataValidationRule<SheetRow>[];
  initialNotes: ICellNote[];
  notes: ICellNote[];
  columnWidths: Record<string, number>;
  rowHeights: Map<number, number>;
  formulaResults: Map<string, unknown>;
  spillRanges: ISpillRange[];
  /** The last edit, for as long as results may still change because of it. */
  lastEdit: ResultChanges | undefined;
  columns: IColumnDef<SheetRow>[];
  columnIndex: Map<string, number>;
}

let builtInFunctions: ReadonlyMap<string, unknown> | undefined;

/**
 * Formulas of a file that the grid's engine can evaluate. For the others
 * (unknown functions or names, missing sheets) the grid shows the result the
 * file has, and export leaves the result to Excel.
 */
function engineCanEvaluate(formula: string, sheetNames: ReadonlySet<string>): boolean {
  builtInFunctions ??= createBuiltInFunctions();
  try {
    return tokenize(formula.slice(1)).every(({ type, value }) =>
      type === 'FUNCTION' ? builtInFunctions?.has(value.toUpperCase()) : type === 'SHEET_REF' ? sheetNames.has(value) : type !== 'IDENTIFIER');
  } catch {
    return false;
  }
}

const isBlank = (value: unknown) => value === '' || value === null || value === undefined;

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return Object.is(a, b) || (isBlank(a) && isBlank(b));
}

const boxOf = ({ anchorCol, anchorRow, endCol, endRow }: ISpillRange): Box => ({ top: anchorRow, left: anchorCol, bottom: endRow, right: endCol });
const covers = (range: ISpillRange, col: number, row: number) => contains(boxOf(range), row, col);
const isAnchor = (range: ISpillRange, col: number, row: number) => range.anchorCol === col && range.anchorRow === row;
const keyAt = (col: number, row: number) => cellKey(row, indexToColumnLetter(col));
const placeOf = (key: string): { row: number; col: number } => {
  const split = key.indexOf(':');
  return { row: Number(key.slice(0, split)), col: columnLetterToIndex(key.slice(split + 1)) };
};

/** The lists are replaced, never changed, so one index does for as long as a list is used. */
const spillIndexes = new WeakMap<readonly ISpillRange[], RangeIndex<ISpillRange>>();
/** The array that fills a cell, which can be the cell with its formula. */
function spillAt(ranges: readonly ISpillRange[] | undefined, col: number, row: number): ISpillRange | undefined {
  if (!ranges?.length) return undefined;
  let index = spillIndexes.get(ranges);
  if (!index) spillIndexes.set(ranges, index = new RangeIndex(boxOf, ranges));
  return index.at(row, col);
}
/** The array whose formula is in a cell. */
function spillFrom(ranges: readonly ISpillRange[] | undefined, col: number, row: number): ISpillRange | undefined {
  const spill = spillAt(ranges, col, row);
  return spill && isAnchor(spill, col, row) ? spill : undefined;
}

type Box = Range;
const overlaps = (a: Box, b: Box) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;

/** The places in a range, row by row. */
function cellsOf(range: Range | undefined): Array<{ row: number; col: number }> {
  const places: Array<{ row: number; col: number }> = [];
  if (range) for (let row = range.top; row <= range.bottom; row++) for (let col = range.left; col <= range.right; col++) places.push({ row, col });
  return places;
}

function setOrDelete<T>(map: Map<string, T>, key: string, value: T | undefined): void {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
}

/** Cells an array formula of the file can fill. For a larger one the grid shows the first value. */
const MAX_BLOCK = 100_000;
/** Steps a user can undo. */
const HISTORY = 100;

function editsOf(state: MutableSheetState): SheetEdits {
  const { source, merges, frozen, freezeEdited, dataValidations, notes, initialNotes, columnWidths, rowHeights, spillRanges, formulaResults } = state;
  const { formatting } = source;
  const rows = new Map(state.rows.flatMap((row, i) => row === state.initialRows[i] ? [] : [[i, row] as const]));
  const styles = new Map<string, XlsxCellStyle | undefined>();
  for (const [key, style] of state.styles) if (formatting.styles.get(key) !== style) styles.set(key, style);
  for (const key of formatting.styles.keys()) if (!state.styles.has(key)) styles.set(key, undefined);
  const results = new Map<string, unknown>();
  // In other rows, a result is either what the file has for the cell, or it is new.
  for (const row of rows.keys()) for (const { columnId } of state.columns) results.set(cellKey(row, columnId), undefined);
  for (const [key, result] of formulaResults) {
    const { row, col } = placeOf(key);
    if (results.has(key) || !Object.is(result, source.rows[row]?.[indexToColumnLetter(col)])) results.set(key, result);
  }
  return {
    headerPromoted: formatting.headerPromoted, opened: { merges: formatting.merges, dataValidations: source.dataValidations },
    whole: { merges, frozen, freezeEdited, dataValidations, notes, initialNotes, columnWidths, rowHeights, spillRanges },
    rows, styles, results,
  };
}

/** Bring a sheet that was just opened to where it was. */
function redoEdits(state: MutableSheetState, { opened, whole, rows, styles, results }: SheetEdits): void {
  const { source } = state;
  Object.assign(state, whole, { source: { ...source, dataValidations: opened.dataValidations, formatting: { ...source.formatting, merges: opened.merges } } });
  if (rows.size) state.rows = state.rows.slice();
  for (const [index, row] of rows) state.rows[index] = row;
  for (const [key, style] of styles) setOrDelete(state.styles, key, style);
  for (const [key, result] of results) setOrDelete(state.formulaResults, key, result);
}

/** By sheet name, for which case doesn't matter in Excel. */
class SheetMap<T> extends Map<string, T> {
  override get(name: string): T | undefined { return super.get(name.toLowerCase()); }
  override has(name: string): boolean { return super.has(name.toLowerCase()); }
  override set(name: string, value: T): this { return super.set(name.toLowerCase(), value); }
}

export class XlsxWorkbookDocument {
  /** The workbook as it was opened. */
  readonly workbook: Workbook;
  readonly options: SheetToGridDataOptions;
  /** The workbook with rows and columns inserted and deleted. Other edits are in the sheet states until export. */
  private current: Workbook;
  private readonly sheets = new SheetMap<MutableSheetState>();
  /** What is wrong with sheets that can't be read. */
  private readonly unreadable = new SheetMap<unknown>();
  private readonly listeners = new Set<() => void>();
  private versionValue = 0;
  private accessors: Record<string, IGridDataAccessor> | null = null;
  private readonly localAccessors = new SheetMap<IGridDataAccessor>();
  private extents = new SheetMap<{ rowCount: number; columnCount: number }>();
  /** The last structure edit in it, unless nothing was inserted or deleted. */
  private lastStep: StructureStep | undefined;
  private readonly history = new UndoRedoStack<HistoryEntry>(HISTORY);
  private batchOpen = false;
  private batchToken = 0;

  constructor(workbook: Workbook, options: SheetToGridDataOptions = {}) {
    this.workbook = workbook;
    this.current = workbook;
    this.options = options;
  }

  /** Changes every time any sheet's state changes. */
  get version(): number {
    return this.versionValue;
  }
  getVersion = (): number => this.versionValue;

  get sheetNames(): string[] {
    return this.workbook.worksheets.map((sheet) => sheet.name);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private emit(): void {
    this.versionValue++;
    for (const listener of [...this.listeners]) listener();
  }

  /** The sheet's grid state, read and mapped on first access. */
  sheet(name: string): XlsxSheetState | undefined {
    return this.state(name);
  }

  /** Whether the sheet has been read, so that {@link sheet} has it at once. */
  isLoaded(name: string): boolean {
    return this.sheets.has(name);
  }

  /** The same, without holding up the page while a large sheet is read. */
  async loadSheet(name: string, signal?: AbortSignal): Promise<XlsxSheetState | undefined> {
    const worksheet = this.worksheet(name);
    if (!worksheet) return undefined;
    if (!this.sheets.has(name)) {
      await worksheet.load(signal).catch((error) => {
        if (!signal?.aborted) this.unreadable.set(name, error);
        throw error;
      });
      const state = await runInTurns(this.opening(worksheet), signal);
      // Something may have opened it, or changed the workbook, in the meantime.
      if (!this.sheets.has(name) && this.worksheet(name) === worksheet) this.sheets.set(name, state);
    }
    return this.state(name);
  }

  /** The sheet itself, for what isn't in the grid state. Rows and columns are where the grid has them. */
  worksheet(name: string): Worksheet | undefined {
    return this.current.getWorksheet(name);
  }

  private state(name: string): MutableSheetState | undefined {
    const worksheet = this.sheets.has(name) ? undefined : this.worksheet(name);
    if (worksheet) {
      this.read(worksheet);
      this.sheets.set(name, runThrough(this.opening(worksheet)));
    }
    return this.sheets.get(name);
  }

  /** Read a sheet. When it is damaged, that takes time only once. */
  private read(worksheet: Worksheet): void {
    if (worksheet.opened) return;
    const { name } = worksheet;
    if (this.unreadable.has(name)) throw this.unreadable.get(name);
    try {
      void worksheet.content;
    } catch (error) {
      this.unreadable.set(name, error);
      throw error;
    }
  }

  private *opening(worksheet: Worksheet, mapped?: SheetGridData): Steps<MutableSheetState> {
    const { name } = worksheet;
    const source = mapped ?? (yield* mapSheet(worksheet, this.options, this.extents.get(name)));
    const { columns, formatting, dataValidations, arrayRanges = [] } = source;
    const offset = formatting.headerPromoted ? 1 : 0;
    const sheetNames = new Set(this.sheetNames);
    // Formulas the grid's engine can evaluate live in the rows as formula text,
    // which the engine follows. The rest keep their cached result in the row;
    // export leaves those cells untouched.
    const rows = source.rows.slice();
    const own = (r: number) => (rows[r] === source.rows[r] ? (rows[r] = { ...rows[r] as SheetRow }) : rows[r] as SheetRow);
    const formulaResults = new Map<string, unknown>();
    for (const [i, formula] of source.initialFormulas.entries()) {
      if (i % 500 === 0) yield;
      const columnId = columns[formula.col]?.columnId;
      if (columnId === undefined || !rows[formula.row]) continue;
      const cached = rows[formula.row]?.[columnId];
      if (cached !== undefined && (formula.readsHeader || !engineCanEvaluate(formula.formula, sheetNames))) continue;
      if (cached !== undefined) formulaResults.set(cellKey(formula.row, columnId), cached);
      own(formula.row)[columnId] = formula.formula;
    }
    // Cells an array formula fills hold results, not input. They are emptied
    // so that the engine can spill into them.
    for (const [i, range] of arrayRanges.entries()) {
      if (i % 500 === 0) yield;
      const anchorId = columns[range.anchorCol]?.columnId;
      if (anchorId === undefined || !isFormulaText(rows[range.anchorRow]?.[anchorId])) continue;
      // A range can be far larger than what the file has cells for.
      for (const row of worksheet.content.rows.within(range.anchorRow + 1 + offset, range.endRow + 1 + offset)) {
        const r = row.number - 1 - offset;
        for (let c = range.anchorCol, end = Math.min(range.endCol, row.cells.length - 1); c <= end; c++) {
          if (!row.cells[c] || isAnchor(range, c, r)) continue;
          const columnId = indexToColumnLetter(c);
          formulaResults.set(cellKey(r, columnId), gridValue(row.cells[c]?.stored));
          if (rows[r] && columns[c]) own(r)[columnId] = '';
        }
      }
    }
    const notes = readSheetNotes(worksheet, source);
    return {
      name, source, offset, rows, formulaResults, columns, dataValidations, notes,
      initialRows: rows,
      initialNotes: notes,
      styles: new Map(formatting.styles),
      merges: formatting.merges,
      frozen: formatting.frozen,
      freezeEdited: false,
      columnWidths: { ...formatting.columnWidths },
      rowHeights: new Map(formatting.rowHeights),
      spillRanges: arrayRanges,
      lastEdit: undefined,
      columnIndex: new Map(columns.map((column, i) => [column.columnId, i])),
    };
  }

  // ---- Edits ------------------------------------------------------------------

  private closeBatch(): void {
    if (!this.batchOpen) return;
    this.batchOpen = false;
    this.history.endBatch();
  }

  private record(state: MutableSheetState, ops: Op[]): void {
    // Edits arriving in the same task (a paste, a fill) are one undo step.
    if (!this.batchOpen) {
      this.batchOpen = true;
      this.history.beginBatch();
      const token = ++this.batchToken;
      queueMicrotask(() => {
        if (!this.batchOpen || this.batchToken !== token) return;
        this.closeBatch();
        this.emit();
      });
    }
    this.history.push(ops.map((op) => ({ sheetName: state.name, op })));
  }

  private rowIndexOf(state: MutableSheetState, rowId: RowId): number {
    const index = Number(rowId);
    return state.rows[index] ? index : -1;
  }

  /** Expects `state.rows` to be an array the grid hasn't seen: it compares the rows of two renders. */
  private applyOp(state: MutableSheetState, op: Op, direction: 'after' | 'before'): void {
    switch (op.t) {
      case 'cell': {
        const row = state.rows[op.rowId];
        if (row) state.rows[op.rowId] = { ...row, [op.columnId]: op[direction] };
        break;
      }
      case 'style': {
        const style = op[direction];
        if (style) state.styles.set(op.key, style);
        else state.styles.delete(op.key);
        // The grid draws a row again when it is a new object.
        const { row: index } = placeOf(op.key);
        const row = state.rows[index];
        if (row) state.rows[index] = { ...row };
        break;
      }
      case 'results':
        for (const [key, change] of op.cells) setOrDelete(state.formulaResults, key, change[direction]);
        state.spillRanges = op[direction];
        break;
      case 'merges': state.merges = op[direction]; break;
      case 'notes': state.notes = op[direction]; break;
      case 'validations': state.dataValidations = op[direction]; break;
      case 'structure':
        if (direction === 'before') this.undoStep(op.step);
        else this.takeStep(op.step);
    }
  }

  private commit(state: MutableSheetState, ops: Op[]): void {
    if (ops.length === 0) return;
    state.rows = state.rows.slice();
    for (const op of ops) this.applyOp(state, op, 'after');
    const edited = ops.filter((op): op is Op & { t: 'cell' } => op.t === 'cell');
    if (edited.length) {
      const changes: ResultChanges = { t: 'results', cells: new Map(), before: state.spillRanges, after: state.spillRanges };
      state.lastEdit = changes;
      for (const { rowId, columnId } of edited) this.forgetResult(state, rowId, columnId);
      ops.push(changes);
    }
    this.record(state, ops);
    this.emit();
  }

  private setResult(state: MutableSheetState, key: string, value: unknown): void {
    const changes = state.lastEdit?.cells;
    const known = changes?.get(key);
    if (known) known.after = value;
    else changes?.set(key, { before: state.formulaResults.get(key), after: value });
    setOrDelete(state.formulaResults, key, value);
  }
  private setSpills(state: MutableSheetState, ranges: ISpillRange[]): void {
    state.spillRanges = ranges;
    if (state.lastEdit) state.lastEdit.after = ranges;
  }

  /** A cell was overwritten: what its formula came to is gone, wherever it went. */
  private forgetResult(state: MutableSheetState, row: number, columnId: string): void {
    const col = state.columnIndex.get(columnId) ?? -1;
    this.setResult(state, cellKey(row, columnId), undefined);
    const spill = spillFrom(state.spillRanges, col, row);
    if (!spill) return;
    // Null, so that export empties the cells it had filled, in and outside the loaded part of the sheet.
    for (const key of [...state.formulaResults.keys()]) {
      const at = placeOf(key);
      if (covers(spill, at.col, at.row)) this.setResult(state, key, null);
    }
    this.setSpills(state, state.spillRanges.filter((range) => range !== spill));
  }

  /** Write cell values (the grid's onCellValueChanged lands here). Formula text starts with "=". */
  setCellValues(sheetName: string, changes: Array<{ rowId: RowId; columnId: string; value: unknown }>): void {
    const state = this.state(sheetName);
    if (!state) return;
    const ops: Op[] = [];
    for (const { rowId, columnId, value } of changes) {
      const row = state.rows[this.rowIndexOf(state, rowId)];
      if (!row || !state.columnIndex.has(columnId)) continue;
      const before = row[columnId];
      if (sameValue(before, value) && typeof before === typeof value) continue;
      ops.push({ t: 'cell', rowId: row.__rowIdx, columnId, before, after: value });
    }
    this.commit(state, ops);
  }

  /** Apply a formatting edit to every cell of a selection. Toggles follow the first cell's state. */
  applyStyle(sheetName: string, selection: XlsxSelection, edit: StyleEdit | { kind: 'bold' | 'italic' | 'underline' | 'strike'; value?: undefined }): void {
    const state = this.state(sheetName);
    if (!state || !selection.rowIds.length || !selection.columnIds.length) return;
    let resolved = edit as StyleEdit;
    if ((edit.kind === 'bold' || edit.kind === 'italic' || edit.kind === 'underline' || edit.kind === 'strike') && edit.value === undefined) {
      const first = state.styles.get(cellKey(selection.rowIds[0] as RowId, selection.columnIds[0] as string));
      resolved = { kind: edit.kind, value: !styleHas(first, edit.kind) };
    }
    const ops: Op[] = [];
    for (const rowId of selection.rowIds) {
      for (const columnId of selection.columnIds) {
        const key = cellKey(rowId, columnId);
        const before = state.styles.get(key);
        const after = applyStyleEdit(before, resolved);
        if (before === after) continue;
        ops.push({ t: 'style', key, before, after });
      }
    }
    this.commit(state, ops);
  }

  /**
   * Apply a border command to the selection's bounding box. `outside` and
   * `inside` are resolved per cell from its position in the box. Undoable and
   * written back to the workbook on export.
   */
  applyBorders(sheetName: string, selection: XlsxSelection, opts: BorderOptions): void {
    const state = this.state(sheetName);
    const box = state && this.bounds(state, selection);
    if (!state || !box) return;
    const ops: Op[] = [];
    for (let r = box.top; r <= box.bottom; r++) {
      const row = state.rows[r] as SheetRow | undefined;
      if (!row) continue;
      for (let c = box.left; c <= box.right; c++) {
        const column = state.columns[c] as IColumnDef<SheetRow> | undefined;
        if (!column) continue;
        const key = cellKey(row.__rowIdx, column.columnId);
        const before = state.styles.get(key);
        const sides = borderSidesForCell(opts, { top: r === box.top, bottom: r === box.bottom, left: c === box.left, right: c === box.right });
        const after = applyBorderSides(before, sides);
        if (before === after) continue;
        ops.push({ t: 'style', key, before, after });
      }
    }
    this.commit(state, ops);
  }

  /** Bounding box of a selection. */
  private bounds(state: MutableSheetState, { rowIds, columnIds }: XlsxSelection): Box | undefined {
    // One at a time: a whole column can be a million rows, too many for Math.min(...rows).
    const span = (indexes: Iterable<number>) => {
      let [first, last] = [Number.POSITIVE_INFINITY, -1];
      for (const index of indexes) {
        if (index < 0) continue;
        if (index < first) first = index;
        if (index > last) last = index;
      }
      return { first, last };
    };
    const rows = span(rowIds.map((id) => this.rowIndexOf(state, id)));
    const columns = span(columnIds.map((id) => state.columnIndex.get(id) ?? -1));
    return rows.last < 0 || columns.last < 0 ? undefined : { top: rows.first, bottom: rows.last, left: columns.first, right: columns.last };
  }

  private mergeBounds(state: MutableSheetState, m: IMergedCell): Box {
    const top = this.rowIndexOf(state, m.rowId);
    const left = state.columnIndex.get(m.columnId) ?? -1;
    return { top, left, bottom: top + (m.rowSpan ?? 1) - 1, right: left + (m.colSpan ?? 1) - 1 };
  }

  /**
   * Merge the selection's bounding box into one block. Like Excel, only the
   * top-left value is kept; the other cells are cleared (undoably).
   */
  mergeCells(sheetName: string, selection: XlsxSelection): void {
    const state = this.state(sheetName);
    const box = state && this.bounds(state, selection);
    if (!state || !box || (box.top === box.bottom && box.left === box.right)) return;
    const anchorRow = state.rows[box.top] as SheetRow;
    const anchorCol = state.columns[box.left] as IColumnDef<SheetRow>;
    const merge: IMergedCell = {
      rowId: anchorRow.__rowIdx,
      columnId: anchorCol.columnId,
      ...(box.bottom > box.top ? { rowSpan: box.bottom - box.top + 1 } : {}),
      ...(box.right > box.left ? { colSpan: box.right - box.left + 1 } : {}),
    };
    const ops: Op[] = [{ t: 'merges', before: state.merges, after: [...state.merges.filter((m) => !overlaps(this.mergeBounds(state, m), box)), merge] }];
    for (let r = box.top; r <= box.bottom; r++) {
      const row = state.rows[r] as SheetRow;
      for (let c = box.left; c <= box.right; c++) {
        if (r === box.top && c === box.left) continue;
        const columnId = (state.columns[c] as IColumnDef<SheetRow>).columnId;
        const before = row[columnId];
        if (!isBlank(before)) ops.push({ t: 'cell', rowId: row.__rowIdx, columnId, before, after: '' });
      }
    }
    this.commit(state, ops);
  }

  /** Remove every merge that intersects the selection. */
  unmergeCells(sheetName: string, selection: XlsxSelection): void {
    const state = this.state(sheetName);
    const box = state && this.bounds(state, selection);
    if (!state || !box) return;
    const kept = state.merges.filter((m) => !overlaps(this.mergeBounds(state, m), box));
    if (kept.length === state.merges.length) return;
    this.commit(state, [{ t: 'merges', before: state.merges, after: kept }]);
  }

  /** Replace the sheet's cell notes (the grid's onCellNotesChange lands here). Undoable. */
  setNotes(sheetName: string, notes: ICellNote[]): void {
    const state = this.state(sheetName);
    if (!state || notes === state.notes) return;
    this.commit(state, [{ t: 'notes', before: state.notes, after: notes }]);
  }

  /** Insert blank data rows before a zero-based grid index (below any promoted header). */
  insertRows(sheetName: string, index: number, count = 1): void {
    if (count < 0) throw new RangeError('Count must be nonnegative');
    this.changeStructure(sheetName, 'row', index, count);
  }

  /** Delete `count` rows at an index, or an array of data indexes, as one undo step. */
  deleteRows(sheetName: string, index: number | readonly number[], count = 1): void {
    if (count < 0) throw new RangeError('Count must be nonnegative');
    this.deleteStructure(sheetName, 'row', index, count);
  }

  private deleteStructure(sheetName: string, axis: StructureAxis, index: number | readonly number[], count: number): void {
    if (typeof index !== 'number') {
      const indexes = [...new Set(index)].sort((a, b) => b - a);
      const state = this.state(sheetName);
      const length = (axis === 'row' ? state?.rows.length : state?.columns.length) ?? 0;
      if (indexes.some((i) => !Number.isInteger(i) || i < 0 || i >= length)) throw new RangeError('Structure edit is outside the loaded sheet');
      this.closeBatch();
      this.history.beginBatch();
      try {
        for (let i = 0; i < indexes.length;) {
          const high = indexes[i] as number;
          let low = high;
          while (indexes[i + 1] === low - 1) { low--; i++; }
          this.changeStructure(sheetName, axis, low, -(high - low + 1));
          i++;
        }
      } finally { this.history.endBatch(); }
      return;
    }
    this.changeStructure(sheetName, axis, index, -count);
  }

  /** Insert blank worksheet columns before a zero-based column index. */
  insertColumns(sheetName: string, index: number, count = 1): void {
    if (count < 0) throw new RangeError('Count must be nonnegative');
    this.changeStructure(sheetName, 'col', index, count);
  }

  /** Delete `count` columns at an index, or an array of column indexes, as one undo step. */
  deleteColumns(sheetName: string, index: number | readonly number[], count = 1): void {
    if (count < 0) throw new RangeError('Count must be nonnegative');
    this.deleteStructure(sheetName, 'col', index, count);
  }

  private changeStructure(sheetName: string, axis: StructureAxis, index: number, count: number): void {
    if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count)) throw new RangeError('Structure edits require integer indexes and counts');
    const state = this.state(sheetName);
    if (!count || !state) return;
    const { offset } = state;
    const isRow = axis === 'row';
    const length = isRow ? state.rows.length : state.columns.length;
    if (index > length || (count < 0 && index - count > length)) throw new RangeError('Structure edit is outside the loaded sheet');
    const source = this.current.getWorksheet(sheetName) as Worksheet;
    const inFile = isRow ? source.rowCount - offset : source.columnCount;
    if (count > 0 && Math.max(length, inFile) + count > (isRow ? MAX_ROW - offset : MAX_COLUMN)) throw new RangeError('Structure edit exceeds Excel worksheet limits');

    this.closeBatch();
    const step: StructureStep = { sheetName, axis, index, count, number: 0, before: this.snapshot(), after: new Map() };
    this.takeStep(step);
    step.after = this.edits();
    this.history.push([{ sheetName, op: { t: 'structure', step } }]);
    this.emit();
  }

  private edits(): Map<string, SheetEdits> {
    return new Map([...this.sheets].map(([name, state]) => [name, editsOf(state)]));
  }
  private snapshot(): DocumentSnapshot {
    return { from: this.lastStep, workbook: this.current, sheets: this.edits(), extents: new Map(this.extents) };
  }

  /** Do a structure edit, for the first time or again. */
  private takeStep(step: StructureStep): void {
    step.before = this.snapshot();
    step.number = (this.lastStep?.number ?? 0) + 1;
    this.perform(step);
    this.lastStep = step;
    this.dropWorkbooks();
  }

  /** Whole workbooks stay at growing distances, so that going back is quick and a long history stays small. */
  private dropWorkbooks(): void {
    let age = 0;
    for (let at = this.lastStep; at?.before.from; at = at.before.from, age++) {
      if (age < 2 * (at.number & -at.number)) {
        // Nobody can undo what comes before.
        if (age >= HISTORY && at.before.workbook) at.before.from = undefined;
      } else at.before.workbook = undefined;
    }
  }

  /** Undo a structure edit. Doing it again starts from the current workbook. */
  private undoStep({ before }: StructureStep): void {
    this.goBack(before);
    before.workbook = undefined;
    this.dropWorkbooks();
  }
  private goBack(before: DocumentSnapshot): void {
    const { from, sheets, extents } = before;
    if (before.workbook || !from) {
      this.current = before.workbook ?? this.workbook;
      this.sheets.clear();
    } else {
      this.goBack(from.before);
      this.perform(from);
      before.workbook = this.current;
    }
    this.extents = new SheetMap(extents);
    for (const name of [...this.sheets.keys()]) if (!sheets.has(name)) this.sheets.delete(name);
    for (const [name, edits] of sheets) {
      const state = this.sheets.get(name) ?? this.reopen(name, edits.headerPromoted);
      redoEdits(state, edits);
      this.sheets.set(name, state);
    }
    this.lastStep = from;
  }

  /** The first row stays the column names, or stays data, whatever it now looks like. */
  private reopen(name: string, headerPromoted: boolean): MutableSheetState {
    const sheet = this.current.getWorksheet(name) as Worksheet;
    return runThrough(this.opening(sheet, sheetToGridData(sheet, { ...this.options, headerRow: headerPromoted ? 'header' : 'none' }, this.extents.get(name))));
  }

  private perform({ sheetName, axis, index, count, after }: StructureStep): void {
    const isRow = axis === 'row';
    const { offset, rows, columns } = this.sheets.get(sheetName) as MutableSheetState;
    this.current = this.toWorkbook();
    const worksheet = this.current.getWorksheet(sheetName) as Worksheet;
    const at = index + 1 + (isRow ? offset : 0);
    if (!isRow) count > 0 ? worksheet.insertColumns(at, count) : worksheet.deleteColumns(at, -count);
    else if (count < 0) worksheet.deleteRows(at, -count);
    else worksheet.insertRows(at, Array.from({ length: count }, () => []));
    this.extents.set(sheetName, {
      rowCount: rows.length + offset + (isRow ? count : 0),
      columnCount: columns.length + (isRow ? 0 : count),
    });
    // References to the sheet changed on the others too.
    for (const [key, { name, source: { formatting } }] of [...this.sheets]) {
      const state = this.reopen(name, formatting.headerPromoted);
      const edits = after.get(key);
      if (edits) redoEdits(state, edits);
      this.sheets.set(key, state);
    }
  }

  /** Replace validation rules; changes are undoable and exported as Excel validations. */
  setDataValidations(sheetName: string, rules: IDataValidationRule<SheetRow>[]): void {
    const state = this.state(sheetName);
    if (state && rules !== state.dataValidations) this.commit(state, [{ t: 'validations', before: state.dataValidations, after: rules }]);
  }

  /** Record a column resize from the grid (pixels). Not part of undo history, like the grid's own resizes. */
  setColumnWidth(sheetName: string, columnId: string, px: number): void {
    const state = this.state(sheetName);
    if (!state?.columnIndex.has(columnId)) return;
    state.columnWidths = { ...state.columnWidths, [columnId]: pxToColumnWidth(px) };
    this.emit();
  }

  /** Record a row resize from the grid (points). Not part of undo history, like column resizes. */
  setRowHeight(sheetName: string, rowId: RowId, points: number): void {
    const state = this.state(sheetName);
    const index = state ? this.rowIndexOf(state, rowId) : -1;
    if (!state || index < 0) return;
    state.rowHeights = new Map(state.rowHeights).set(index, Math.round(points * 100) / 100);
    this.emit();
  }

  /** Record frozen panes for a sheet (grid counts: data rows below the header, leading columns). Not part of undo history. */
  setFreeze(sheetName: string, rows: number, columns: number): void {
    const state = this.state(sheetName);
    if (!state) return;
    const next = { rows: Math.max(0, Math.floor(rows)), columns: Math.max(0, Math.floor(columns)) };
    // The file may have frozen only the header, or hidden columns, which are
    // none in the grid. Unfreezing must still take that away.
    state.freezeEdited = true;
    if (state.frozen.rows === next.rows && state.frozen.columns === next.columns) return;
    state.frozen = next;
    this.emit();
  }

  /** Remember the engine's latest results so cross-sheet reads, styles and export can use them. */
  recordFormulaResults(sheetName: string, { updatedCells, spillRanges }: IRecalcResult): void {
    const state = this.sheets.get(sheetName);
    if (!state) return;
    for (const { col, row, newValue } of updatedCells) {
      const key = keyAt(col, row);
      // Null for a cell that an array has let go of, so that export empties it.
      this.setResult(state, key, newValue === undefined && state.formulaResults.has(key) ? null : newValue);
    }
    if (!spillRanges) return;
    // Arrays the engine can't evaluate keep the extent and the results the file has.
    const updated = new Set(updatedCells.map(({ col, row }) => keyAt(col, row)));
    const kept = state.spillRanges.filter((range) => {
      const value = state.rows[range.anchorRow]?.[indexToColumnLetter(range.anchorCol)];
      return value !== undefined && !isFormulaText(value) && !updated.has(keyAt(range.anchorCol, range.anchorRow));
    });
    const before = state.spillRanges;
    this.setSpills(state, [...kept, ...spillRanges]);
    // The file's arrays may have been larger than the engine ever knew.
    const shrunk = before.filter(({ anchorCol, anchorRow, endCol, endRow }) => {
      const next = spillFrom(state.spillRanges, anchorCol, anchorRow);
      return !next || next.endRow < endRow || next.endCol < endCol;
    });
    if (!shrunk.length) return;
    for (const key of [...state.formulaResults.keys()]) {
      const { col, row } = placeOf(key);
      if (spillAt(shrunk, col, row) && !spillFrom(shrunk, col, row) && !spillAt(state.spillRanges, col, row)) this.setResult(state, key, null);
    }
  }

  // ---- History ------------------------------------------------------------------

  canUndo(sheetName: string): boolean {
    return this.sheets.has(sheetName) && this.history.canUndo;
  }

  canRedo(sheetName: string): boolean {
    return this.sheets.has(sheetName) && this.history.canRedo;
  }

  undo(sheetName: string): void {
    if (!this.sheets.has(sheetName)) return;
    this.closeBatch();
    this.replay(this.history.undo()?.slice().reverse(), 'before');
  }

  redo(sheetName: string): void {
    if (this.sheets.has(sheetName)) this.replay(this.history.redo(), 'after');
  }

  private replay(entries: readonly HistoryEntry[] | null | undefined, direction: 'before' | 'after'): void {
    if (!entries) return;
    const copied = new Set<MutableSheetState>();
    for (const { sheetName, op } of entries) {
      const state = this.sheets.get(sheetName);
      if (!state) continue;
      if (!copied.has(state)) {
        copied.add(state);
        state.rows = state.rows.slice();
        state.lastEdit = undefined;
      }
      this.applyOp(state, op, direction);
    }
    this.emit();
  }

  // ---- Reads for the formula engine -----------------------------------------------

  /** Raw local sheet access in grid coordinates, including unloaded cells. */
  formulaDataAccessor(sheetName: string): IGridDataAccessor {
    const known = this.localAccessors.get(sheetName);
    if (known) return known;
    const state = () => this.sheets.get(sheetName);
    const offset = () => state()?.offset ?? 0;
    const stored = (col: number, row: number) => this.worksheet(sheetName)?.findCell(row + 1 + offset(), col + 1)?.stored;
    // Cells an array formula of the file fills are its results, and not in its way.
    const isFilled = (col: number, row: number) => {
      const array = spillAt(state()?.source.arrayRanges, col, row);
      return array !== undefined && !isAnchor(array, col, row);
    };
    const isLoaded = (col: number, row: number) => !!state()?.rows[row] && !!state()?.columns[col];
    const accessor: IGridDataAccessor = {
      getCellValue: (col, row) => isLoaded(col, row) ? state()?.rows[row]?.[indexToColumnLetter(col)] : isFilled(col, row) ? '' : gridValue(stored(col, row)),
      isCellOccupied: (col, row) => isLoaded(col, row) ? !isBlank(accessor.getCellValue(col, row)) : !isFilled(col, row) && !isBlank(stored(col, row)),
      isCellMerged: (col, row) => {
        const current = state();
        const block = this.worksheet(sheetName)?.content.merges.at(row + 1 + offset(), col + 1);
        // One that starts in the header row isn't among the grid's own.
        if (!current || !isLoaded(col, row) || current.merges === current.source.formatting.merges || (block && block.top <= offset())) return block !== undefined;
        return current.merges.some((merge) => overlaps(this.mergeBounds(current, merge), { top: row, bottom: row, left: col, right: col }));
      },
      getFixedArray: (col, row) => {
        const formula = stored(col, row);
        if (!(formula instanceof FormulaValue) || formula.array === undefined || formula.dynamic) return undefined;
        const [current, columnId] = [state(), indexToColumnLetter(col)];
        // A formula somebody typed over it is one of today's.
        if (current && isLoaded(col, row) && current.rows[row]?.[columnId] !== current.initialRows[row]?.[columnId]) return undefined;
        const [range] = parseRanges(formula.array);
        if (!range) return undefined;
        const size = { rows: range.bottom - range.top + 1, cols: range.right - range.left + 1 };
        if (size.rows * size.cols > MAX_BLOCK) return undefined;
        // Excel doesn't let people change some cells of the block. Here it gives them up when they do.
        const isFree = cellsOf(range).slice(1).every((at) => !accessor.isCellOccupied?.(at.col - 1, at.row - 1 - offset()) && !accessor.isCellMerged?.(at.col - 1, at.row - 1 - offset()));
        return isFree ? size : { rows: 1, cols: 1 };
      },
      getRowCount: () => (this.worksheet(sheetName)?.rowCount ?? 0) - offset(),
      getColumnCount: () => this.worksheet(sheetName)?.columnCount ?? 0,
    };
    this.localAccessors.set(sheetName, accessor);
    return accessor;
  }

  /**
   * Formula-engine accessors for every sheet, reading the current grid state
   * of opened sheets and the workbook for the rest. Stable per document.
   */
  sheetAccessors(): Record<string, IGridDataAccessor> {
    if (this.accessors) return this.accessors;
    const accessors: Record<string, IGridDataAccessor> = Object.create(null);
    for (const name of this.sheetNames) accessors[name] = this.sheetAccessor(name);
    this.accessors = accessors;
    return accessors;
  }

  private sheetAccessor(name: string): IGridDataAccessor {
    const worksheet = () => {
      const sheet = this.worksheet(name);
      try {
        if (sheet) this.read(sheet);
      } catch {
        throw new FormulaError('#REF!', `The sheet ${name} is damaged`);
      }
      return sheet;
    };
    const stored = (col: number, row: number) => worksheet()?.findCell(row + 1, col + 1)?.stored;
    const spillEnd = (end: 'endRow' | 'endCol') => this.sheets.get(name)?.spillRanges.reduce((last, range) => Math.max(last, range[end] + 1), 0) ?? 0;
    return {
      getCellValue: (col, sheetRow) => {
        const state = this.sheets.get(name);
        if (!state) return gridValue(stored(col, sheetRow));
        const row = sheetRow - state.offset;
        const columnId = state.columns[col]?.columnId;
        const loaded = columnId === undefined ? undefined : state.rows[row];
        const value = loaded && columnId !== undefined ? loaded[columnId] : undefined;
        if (loaded && !isBlank(value) && !isFormulaText(value)) return value;
        const key = keyAt(col, row);
        const isResult = isFormulaText(value) || spillAt(state.spillRanges, col, row) !== undefined;
        if (isResult && state.formulaResults.has(key)) return state.formulaResults.get(key);
        return loaded && !isFormulaText(value) ? value : gridValue(stored(col, sheetRow));
      },
      getSpillRange: (col, sheetRow) => {
        const state = this.sheets.get(name);
        if (state) {
          const { offset } = state;
          const spill = spillFrom(state.spillRanges, col, sheetRow - offset);
          return spill && { ...spill, anchorRow: spill.anchorRow + offset, endRow: spill.endRow + offset };
        }
        const value = stored(col, sheetRow);
        const range = value instanceof FormulaValue && value.array ? parseRange(value.array) : undefined;
        return range ? { anchorCol: range.start.col, anchorRow: range.start.row, endCol: range.end.col, endRow: range.end.row } : undefined;
      },
      getRowCount: () => Math.max(worksheet()?.rowCount ?? 0, spillEnd('endRow') + (this.sheets.get(name)?.offset ?? 0)),
      getColumnCount: () => Math.max(worksheet()?.columnCount ?? 0, spillEnd('endCol')),
    };
  }

  // ---- Export ------------------------------------------------------------------

  /**
   * The workbook to save: a copy with every opened sheet's edits written back.
   * Formulas are written as formulas with the latest known result.
   */
  toWorkbook(): Workbook {
    const out = this.current.clone();
    const states = [...this.sheets.values()];
    const written = states.flatMap((state) => {
      const sheet = out.getWorksheet(state.name);
      return sheet ? [{ state, sheet, changed: this.writeValues(state, sheet) }] : [];
    });
    // One changed value can change a formula anywhere, and so can a row that is gone.
    const changed = this.current !== this.workbook || written.some((sheet) => sheet.changed);
    // Results on sheets nobody opened are from before the change.
    if (changed) out.calcProperties.fullCalcOnLoad = true;
    for (const { state, sheet } of written) {
      this.writeResults(state, sheet, changed);
      this.writeFormatting(state, sheet);
    }
    return out;
  }

  /** The .xlsx file, made without holding up the page. */
  async toBlob(options?: { signal?: AbortSignal }): Promise<Blob> {
    return saveXlsx(this.toWorkbook(), options);
  }

  /** Save as a downloaded .xlsx (browser only), or as .xlsm when the workbook has macros. */
  async download(filename = 'workbook.xlsx'): Promise<void> {
    const blob = await this.toBlob();
    triggerBlobDownload(blob, fittingName(filename, blob.type));
  }

  /** Write changed merges and values. Returns whether there were any changed values. */
  private writeValues(state: MutableSheetState, sheet: Worksheet): boolean {
    const { offset, initialRows, columns } = state;
    const { merges } = sheet.content;
    const [mergesBefore, mergesNow] = [new Set(state.source.formatting.merges), new Set(state.merges)];
    const changedMerges = (list: Iterable<IMergedCell>, kept: ReadonlySet<IMergedCell>) => [...list].filter((merge) => !kept.has(merge)).map((merge) => this.mergeBounds(state, merge))
      .filter(({ top, left }) => top >= 0 && left >= 0).map(({ top, left, bottom, right }) => ({ top: top + 1 + offset, bottom: bottom + 1 + offset, left: left + 1, right: right + 1 }));
    // Values go in between: cells of a block that is gone can have one, and a new block empties the cells it covers.
    for (const range of changedMerges(mergesBefore, mergesNow)) merges.removeCrossing(range);
    let changed = false;
    state.rows.forEach((row, index) => {
      const initial = initialRows[index];
      if (row === initial) return;
      columns.forEach(({ columnId }, c) => {
        const value = row[columnId];
        if (sameValue(value, initial?.[columnId])) return;
        changed = true;
        const cell = sheet.getCell(index + 1 + offset, c + 1);
        // A covered cell has no value of its own, and setting one would go to the block's first cell.
        // The grid doesn't show a block that starts in the header row, so there people can fill in the rest.
        if (cell.master !== cell) {
          if (cell.master.row > offset || isBlank(value)) return;
          merges.removeCrossing({ top: cell.row, bottom: cell.row, left: cell.col, right: cell.col });
        }
        // The grid shows a link's text only, so nobody would see that new text still leads to the old address.
        cell.hyperlink = undefined;
        // Excel can't open a file with a formula it can't parse, such as one somebody didn't finish.
        cell.value = isFormulaText(value) && isFormula(value.slice(1)) ? { formula: rebaseFormulaRows(value, offset) } : cellInput(value);
      });
    });
    for (const range of changedMerges(mergesNow, mergesBefore)) {
      // One the grid can't show, such as a block that starts in the header row.
      merges.removeCrossing(range);
      for (const row of sheet.content.rows.within(range.top, range.bottom)) {
        for (const cell of row.cells.slice(range.left - 1, range.right)) if (cell && cell.stored !== null && (cell.row > range.top || cell.col > range.left)) cell.value = null;
      }
      merges.add(range);
    }
    return changed;
  }

  /** Write what formulas came to: everywhere after a change, otherwise only where the file doesn't say. */
  private writeResults(state: MutableSheetState, sheet: Worksheet, changed: boolean): void {
    const { offset, rows, initialRows, columns, spillRanges, source: { initialFormulas } } = state;
    const local = this.formulaDataAccessor(state.name);
    const sheetNames = new Set(this.sheetNames.filter((name) => !this.unreadable.has(name)));
    const readHeader = new Set(initialFormulas.filter(({ readsHeader }) => readsHeader).map(({ col, row }) => keyAt(col, row)));
    for (const [key, result] of state.formulaResults) {
      const { row, col } = placeOf(key);
      const columnId = columns[col]?.columnId ?? '';
      const value = rows[row]?.[columnId];
      if (isFormulaText(value)) {
        const cell = sheet.findCell(row + 1 + offset, col + 1);
        if (!(cell?.stored instanceof FormulaValue) || (!changed && cell.stored.result !== null)) continue;
        // Excel can work out what the grid's engine can't, but it wouldn't if the file said what that came to.
        // After an edit it always does, and a formula somebody typed can use a function the app added.
        const isUnsure = value === initialRows[row]?.[columnId] && (cell.stored.result === null || this.unreadable.size > 0);
        if (isUnsure && (readHeader.has(key) || !engineCanEvaluate(value, sheetNames))) continue;
        cell.result = formulaResult(result);
        const spill = spillFrom(spillRanges, col, row);
        if (spill) this.writeSpill(state, cell, spill);
        // It stays an array formula, but has no claim on other cells any more.
        else if (cell.stored.array !== undefined) cell.stored = cell.stored.with({ array: cell.address });
      } else if (changed && isBlank(value) && (local.isCellOccupied?.(col, row) === false)) {
        const cell = sheet.getCell(row + 1 + offset, col + 1);
        if (!cell.isMerged) cell.value = cellInput(result);
      }
    }
  }

  private writeSpill({ offset, source, rows, initialRows }: MutableSheetState, cell: Cell, { anchorCol, anchorRow, endCol, endRow }: ISpillRange): void {
    if (!(cell.stored instanceof FormulaValue)) return;
    const range: Range = { top: anchorRow + 1 + offset, left: anchorCol + 1, bottom: endRow + 1 + offset, right: endCol + 1 };
    // An array formula of the file that nobody edited stays of the kind it was.
    const columnId = indexToColumnLetter(anchorCol);
    const isOriginal = spillFrom(source.arrayRanges, anchorCol, anchorRow) && rows[anchorRow]?.[columnId] === initialRows[anchorRow]?.[columnId];
    cell.stored = cell.stored.with({ array: encodeRange(range), dynamic: isOriginal ? cell.stored.dynamic : true });
  }

  private writeFormatting(state: MutableSheetState, sheet: Worksheet): void {
    const { offset, columnIndex, source: { formatting, dataValidations } } = state;
    const cellAt = (key: string): Cell | undefined => {
      const { row, col } = placeOf(key);
      return state.rows[row] && state.columns[col] ? sheet.getCell(row + 1 + offset, col + 1) : undefined;
    };
    for (const key of new Set([...formatting.styles.keys(), ...state.styles.keys()])) {
      const style = state.styles.get(key);
      const cell = style === formatting.styles.get(key) ? undefined : cellAt(key);
      if (cell) cell.style = style;
    }
    for (const [columnId, width] of Object.entries(state.columnWidths)) {
      const col = columnIndex.get(columnId);
      if (col !== undefined && formatting.columnWidths[columnId] !== width) sheet.getColumn(col + 1).width = width;
    }
    for (const [index, height] of state.rowHeights) {
      if (formatting.rowHeights.get(index) !== height) sheet.getRow(index + 1 + offset).height = height;
    }
    if (state.dataValidations !== dataValidations) {
      writeDataValidations(sheet, state.dataValidations, { headerPromoted: formatting.headerPromoted, rowCount: state.rows.length, columnCount: state.columns.length }, state.rows);
    }
    if (state.notes !== state.initialNotes) writeSheetNotes(state.initialNotes, state.notes, (rowId, columnId) => cellAt(cellKey(rowId, columnId)));
    if (state.freezeEdited) this.writeFreeze(state, sheet);
  }

  private writeFreeze({ frozen, columns, offset }: MutableSheetState, sheet: Worksheet): void {
    // The grid counts visible columns; the file counts all of them, and the header as a row.
    let xSplit = 0;
    for (let visible = 0; visible < frozen.columns && xSplit < columns.length; xSplit++) if (columns[xSplit]?.defaultVisible !== false) visible++;
    const ySplit = frozen.rows || frozen.columns ? frozen.rows + offset : 0;
    const views = [...sheet.views];
    const index = Math.max(0, views.findIndex((view) => view.state === 'frozen'));
    // Keep the view's other settings, and the other views.
    const { state: _state, xSplit: _x, ySplit: _y, topLeftCell: _topLeft, activePane: _pane, ...settings } = (views[index] ?? {}) as WorksheetView;
    views[index] = xSplit || ySplit ? { ...settings, state: 'frozen', xSplit, ySplit, topLeftCell: encodeAddress(ySplit + 1, xSplit + 1) } : { ...settings, state: 'normal' };
    sheet.views = views;
  }
}
