// An editable view of a workbook: the grid state of every sheet the user has
// opened (values, styles, merges, column widths), one undo history covering all
// of it, and export back to .xlsx.
//
// Export starts from a copy of the workbook and writes back only what changed.
// Everything the grid has no place for (rich text, links, print setup, charts,
// sheets the user never opened, header rows) stays as the file has it.

import { UndoRedoStack, triggerBlobDownload, columnLetterToIndex, type ICellNote, type IDataValidationRule, type ISpillRange, type RowId } from '@alaarab/ogrid-core';
import { FormulaError, type FormulaEngine, type IFormulaFunction, type IGridDataAccessor, type StructureAxis } from '@alaarab/ogrid-core/formula';
import { arrayBlock, Calculator, isCalculated, type Place, type ShiftSince } from './calculator';
import { applyBorderSides, applyStyleEdit, borderSidesForCell, styleHas, type BorderOptions, type StyleEdit, type XlsxCellStyle } from './cellStyles';
import { writeSheetNotes } from './cellNotes';
import { cellInput, isBlank, isKeptText } from './cellValues';
import { FileFormulas } from './fileFormulas';
import { writeDataValidations } from './dataValidation';
import type { IMergedCell, XlsxSelection } from './gridAdapter';
import { loadMoreFunctions, moreFunctions } from './moreFunctions';
import { cellKey, mapSheet, sheetToGridData, sizeWithRoom, usedExtent, type SheetRow, type SheetSize, type SheetToGridDataOptions } from './sheetMapper';
import { sameValue, setOrDelete, SheetState, type SheetEdits, type SheetView, type XlsxSheetState } from './sheetState';
import { saveXlsx, type Cell, type Workbook, type Worksheet, type WorksheetView } from './workbook';
import { encodeAddress, intersects, MAX_COLUMN, MAX_ROW, type Range } from './workbook/address';
import { moveIndex, moveSpan } from './workbook/references';
import { runInTurns, runThrough, type Steps } from './workbook/steps';
import { pxToColumnWidth } from './workbook/units';
import { copyForExport, fittingName } from './workbook/writeWorkbook';

export type { XlsxSheetState };

type Op =
  | { t: 'cell'; rowId: number; columnId: string; before: unknown; after: unknown }
  | { t: 'styles'; cells: StyleChange[] }
  | { t: 'merges'; before: IMergedCell[]; after: IMergedCell[] }
  | { t: 'notes'; size: SheetSize; before: ICellNote[]; after: ICellNote[] }
  | { t: 'validations'; size: SheetSize; before: IDataValidationRule<SheetRow>[] | undefined; after: IDataValidationRule<SheetRow>[] }
  | { t: 'structure'; step: StructureStep };

interface StyleChange { key: string; before: XlsxCellStyle | undefined; after: XlsxCellStyle | undefined }

type EditStyle = (style: XlsxCellStyle | undefined) => XlsxCellStyle | undefined;
interface Restyling { rowId: RowId; columnId: string; edit: EditStyle }

interface HistoryEntry { sheetName: string; op: Op }

interface Spot { col: number; row: number }
type CellMoves = ReadonlyArray<{ from: Spot; to: Spot }>;

/** What other parts of the workbook have to follow. */
type StructureChange =
  /** Rows or columns inserted, or deleted when `count` is negative. */
  | { kind: 'shift'; axis: StructureAxis; index: number; count: number }
  /** Cells that got another place, by sheet row and column from zero. */
  | { kind: 'cells'; cells: CellMoves };

interface StructureStep {
  sheetName: string;
  change: StructureChange;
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
  /** What happened since the results in it were right, if that is known. */
  since: ShiftSince | undefined;
  sheets: Map<string, SheetEdits>;
  extents: Map<string, { rowCount: number; columnCount: number }>;
}

const placeOf = (key: string): { row: number; col: number } => {
  const split = key.indexOf(':');
  return { row: Number(key.slice(0, split)), col: columnLetterToIndex(key.slice(split + 1)) };
};

/** The same function, giving cells that looked the same one new style to share. */
function shared(edit: EditStyle): EditStyle {
  const known = new Map<XlsxCellStyle | undefined, XlsxCellStyle | undefined>();
  return (style) => {
    if (!known.has(style)) known.set(style, edit(style));
    return known.get(style);
  };
}

/** Steps a user can undo. */
const HISTORY = 100;

export interface XlsxDocumentOptions extends SheetToGridDataOptions {
  /** Functions that formulas can use besides Excel's, by name. */
  formulaFunctions?: Record<string, IFormulaFunction>;
}

/** A formula engine with a sheet of the workbook, as `<OGrid>` takes one. */
export interface SheetFormulaEngine {
  engine: FormulaEngine;
  accessor: IGridDataAccessor;
  sheet: string;
  /** Changes when there are other results. */
  version: number;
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
  readonly options: XlsxDocumentOptions;
  /** The workbook with rows and columns inserted and deleted. Other edits are in the sheet states until export. */
  private current: Workbook;
  /** What happened since the results in it were right. Undefined when they all can be old. */
  private since: ShiftSince | undefined;
  private readonly sheets = new SheetMap<SheetState>();
  private readonly listeners = new Set<() => void>();
  private versionValue = 0;
  /** Undefined after rows or columns came or went, until something needs it. */
  private calculator: Calculator | undefined;
  /** What the versions of earlier calculators came to. */
  private calculations = 0;
  private extents = new SheetMap<{ rowCount: number; columnCount: number }>();
  /** The last structure edit in it, unless nothing was inserted or deleted. */
  private lastStep: StructureStep | undefined;
  private readonly history = new UndoRedoStack<HistoryEntry>(HISTORY);
  private hasRoom = false;
  private batchOpen = false;
  /** Sheets whose `rows` nobody got since they were copied, so that more edits in the same task need no other copy. */
  private readonly unseen = new Set<SheetState>();
  private batchToken = 0;

  constructor(workbook: Workbook, options: XlsxDocumentOptions = {}) {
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

  // ---- Formulas -------------------------------------------------------------------

  /** Has the formulas of all sheets that are open, and of those they depend on. */
  private get calculated(): Calculator {
    if (this.calculator) return this.calculator;
    // Somebody can have changed the workbook before the document got it.
    const isStale = this.current !== this.workbook || this.workbook.calcProperties.fullCalcOnLoad === true || this.workbook.moveKinds.size > 0
      || this.workbook.worksheets.some((sheet) => sheet.opened?.edited);
    const calculator = new Calculator(this.current, {
      stateOf: (name) => this.sheets.get(name), isStale, since: this.since, functions: this.formulaFunctions, hasMoreFunctions: moreFunctions() !== undefined,
      onFiltered: () => { if (this.calculator === calculator) this.emit(); },
    });
    this.calculator = calculator;
    for (const { name } of this.sheets.values()) runThrough(calculator.open(name));
    return calculator;
  }
  /** What formulas can use besides the functions of the engine. */
  get formulaFunctions(): Record<string, IFormulaFunction> | undefined {
    const more = moreFunctions();
    if (this.functions?.more !== more) this.functions = { more, all: more && { ...more, ...this.options.formulaFunctions } };
    return this.functions?.all ?? this.options.formulaFunctions;
  }
  private functions: { more: Record<string, IFormulaFunction> | undefined; all: Record<string, IFormulaFunction> | undefined } | undefined;

  /** Load the functions that few workbooks use, such as NORM.DIST and PRICE. */
  private async loadFunctions(): Promise<void> {
    let more: Record<string, IFormulaFunction>;
    try {
      more = await loadMoreFunctions();
    } catch {
      // Their formulas keep the results they have.
      return;
    }
    // One that is made from now on has them already.
    const { calculator } = this;
    if (!calculator) return;
    const { version } = calculator;
    calculator.addFunctions(more);
    if (calculator.version !== version) this.emit();
  }
  /** The same if a formula has no result without them, or an old one. */
  async completeFormulas(): Promise<void> {
    if (this.calculated.lacksFunctions) await this.loadFunctions();
  }

  private dropCalculator(): void {
    this.calculations += (this.calculator?.version ?? 0) + 1;
    this.calculator = undefined;
  }

  /**
   * The formulas of the workbook, to show a sheet with in a grid: pass it as
   * `formulaEngine`. The document keeps it up to date; don't change it.
   */
  formulaEngine(sheetName: string): SheetFormulaEngine | undefined {
    const state = this.state(sheetName);
    if (!state) return undefined;
    const calculator = this.calculated;
    return { engine: calculator.engine, accessor: calculator.accessor(state.name), sheet: state.name, version: this.calculations + calculator.version };
  }

  /** What a cell shows: what its formula or that of an array came to, or its value. An error is its code. */
  getValue(sheetName: string, rowId: RowId, columnId: string): unknown {
    const state = this.state(sheetName);
    const [row, col] = [state?.rowIndexOf(rowId) ?? -1, state?.columnIndex.get(columnId)];
    if (!state || row < 0 || col === undefined) return undefined;
    const value = this.calculated.valueAt({ sheet: state.name, col, row: row + state.offset });
    return value instanceof FormulaError ? value.type : value;
  }

  /**
   * Get ready for edits without holding up the page: load the functions that few
   * workbooks use, and read the sheets that formulas of open ones depend on.
   * Otherwise the first edit has to wait for those sheets.
   */
  async prepareFormulas(signal?: AbortSignal): Promise<void> {
    await this.loadFunctions();
    signal?.throwIfAborted();
    const calculator = this.calculated;
    const { version } = calculator;
    await runInTurns(calculator.prepare(), signal);
    if (this.calculator === calculator && calculator.version !== version) this.emit();
  }

  // ---- Sheets ---------------------------------------------------------------------

  private emit(): void {
    this.versionValue++;
    for (const listener of [...this.listeners]) listener();
  }

  /** The sheet's grid state, read and mapped on first access. */
  sheet(name: string): XlsxSheetState | undefined {
    const state = this.state(name);
    if (state) this.unseen.delete(state);
    return state;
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
      this.calculated.openWorksheet(worksheet);
      await worksheet.load(signal);
      const state = await runInTurns(this.opening(worksheet), signal);
      const calculator = this.calculated;
      const { version } = calculator;
      if (this.isCurrent(worksheet)) await runInTurns(calculator.open(worksheet.name), signal);
      // Something may have opened it, or changed the workbook, in the meantime.
      if (!this.sheets.has(name) && this.isCurrent(worksheet) && this.calculator === calculator) {
        this.sheets.set(name, state);
        if (calculator.version !== version) this.emit();
      }
    }
    return this.state(name);
  }
  private isCurrent(worksheet: Worksheet): boolean {
    return this.worksheet(worksheet.name) === worksheet;
  }

  /** The sheet itself, for what isn't in the grid state. Rows and columns are where the grid has them. */
  worksheet(name: string): Worksheet | undefined {
    return this.current.getWorksheet(name);
  }

  private state(name: string): SheetState | undefined {
    const worksheet = this.sheets.has(name) ? undefined : this.worksheet(name);
    if (worksheet) {
      const calculator = this.calculated;
      calculator.openWorksheet(worksheet);
      this.sheets.set(name, runThrough(this.opening(worksheet)));
      runThrough(calculator.open(worksheet.name));
    }
    return this.sheets.get(name);
  }

  private *opening(worksheet: Worksheet): Steps<SheetState> {
    return yield* SheetState.open(worksheet, yield* mapSheet(worksheet, this.options, this.sizeFor(worksheet)));
  }
  private sizeFor(worksheet: Worksheet): SheetSize | undefined {
    return this.extents.get(worksheet.name) ?? (this.hasRoom ? sizeWithRoom(usedExtent(worksheet), this.options) : undefined);
  }

  /** From now on, open sheets with blank rows and columns after their data, for people to type in. */
  keepRoom(): void { this.hasRoom = true; }

  /**
   * Add blank rows and columns at the end of a sheet if few are left there, or
   * so many that it has the `wanted` size. Not an edit: they are only saved
   * once they have something in them. Returns whether any were added.
   */
  makeRoom(sheetName: string, wanted: Partial<SheetSize> = {}): boolean {
    const state = this.state(sheetName);
    if (!state || state.source.truncated) return false;
    const { filled, lastRow, columns } = state;
    const now = { rowCount: lastRow, columnCount: columns.length };
    const needed = { rowCount: Math.max(filled.rowCount, wanted.rowCount ?? 0), columnCount: Math.max(filled.columnCount, wanted.columnCount ?? 0) };
    if (now.rowCount >= needed.rowCount + 5 && now.columnCount > needed.columnCount) return false;
    const size = sizeWithRoom(needed, this.options);
    if (!size || (size.rowCount <= now.rowCount && size.columnCount <= now.columnCount)) return false;
    this.extendSheet(sheetName, state, size);
    this.emit();
    return true;
  }

  private extendSheet(sheetName: string, state: SheetState, size: SheetSize): void {
    this.extents.set(sheetName, { rowCount: Math.max(size.rowCount, state.lastRow), columnCount: Math.max(size.columnCount, state.columns.length) });
    const next = this.reopen(sheetName, state.source.formatting.headerPromoted);
    next.extend(state);
    this.sheets.set(sheetName, next);
  }

  // ---- Edits ------------------------------------------------------------------

  private closeBatch(): void {
    if (!this.batchOpen) return;
    this.batchOpen = false;
    this.unseen.clear();
    this.history.endBatch();
  }

  /** Edits arriving in the same task (a paste, a fill) are one undo step. */
  private openBatch(): void {
    if (this.batchOpen) return;
    this.batchOpen = true;
    this.history.beginBatch();
    const token = ++this.batchToken;
    queueMicrotask(() => {
      if (!this.batchOpen || this.batchToken !== token) return;
      this.closeBatch();
      this.emit();
    });
  }

  /** Expects `state.rows` to be an array the grid hasn't seen: it compares the rows of two renders. */
  private applyOp(state: SheetState, op: Op, direction: 'after' | 'before'): void {
    switch (op.t) {
      case 'cell': {
        const row = state.rows[op.rowId];
        if (row) state.rows[op.rowId] = { ...row, [op.columnId]: op[direction] };
        if (!isBlank(op[direction])) state.markFilled(op.rowId, state.columnIndex.get(op.columnId) ?? 0);
        break;
      }
      case 'styles': {
        let last = -1;
        for (const { key, [direction]: style } of op.cells) {
          setOrDelete(state.styles, key, style);
          // The grid draws a row again when it is a new object.
          const { row: index } = placeOf(key);
          const row = index === last ? undefined : state.rows[index];
          if (row) state.rows[index] = { ...row };
          last = index;
        }
        break;
      }
      case 'merges': state.merges = op[direction]; break;
      case 'notes': state.notes = op[direction]; break;
      case 'validations': state.dataValidations = state.validationsForSize(op[direction], op.size); break;
      case 'structure':
        if (direction === 'before') this.undoStep(op.step);
        else this.takeStep(op.step);
    }
  }

  private commit(state: SheetState, ops: Op[]): void {
    if (ops.length === 0) return;
    // Before the edit: formulas are taken in as they are in the file.
    void this.calculated;
    this.openBatch();
    if (!this.unseen.has(state)) state.rows = state.rows.slice();
    this.unseen.add(state);
    for (const op of ops) this.applyOp(state, op, 'after');
    const entries = ops.map((op) => ({ sheetName: state.name, op }));
    this.calculate(entries);
    this.history.push(entries);
    this.emit();
  }

  /** Let the formulas know what an edit changed. */
  private calculate(entries: readonly HistoryEntry[]): void {
    const { calculator } = this;
    if (!calculator) return;
    const [edited, merged]: [Place[], Place[]] = [[], []];
    for (const { sheetName, op } of entries) {
      const state = this.sheets.get(sheetName);
      if (!state) continue;
      const place = (row: number, col: number): Place => ({ sheet: state.name, col, row: row + state.offset });
      if (op.t === 'cell') edited.push(place(op.rowId, state.columnIndex.get(op.columnId) ?? -1));
      if (op.t !== 'merges') continue;
      const [before, after] = [new Set(op.before), new Set(op.after)];
      for (const merge of [...op.before.filter((each) => !after.has(each)), ...op.after.filter((each) => !before.has(each))]) {
        const { top, left, bottom, right } = state.boundsOf(merge);
        for (let row = top; row <= Math.min(bottom, state.rows.length - 1); row++) for (let col = left; col <= Math.min(right, state.columns.length - 1); col++) merged.push(place(row, col));
      }
    }
    calculator.update(edited.filter(({ col }) => col >= 0));
    if (merged.length) calculator.updateMerged(merged);
  }

  /** Write cell values (the grid's onCellValueChanged lands here). Formula text starts with "=". */
  setCellValues(sheetName: string, changes: Array<{ rowId: RowId; columnId: string; value: unknown }>): void {
    const state = this.state(sheetName);
    if (!state) return;
    const ops: Op[] = [];
    for (const { rowId, columnId, value } of changes) {
      const row = state.rows[state.rowIndexOf(rowId)];
      if (!row || !state.columnIndex.has(columnId)) continue;
      const before = row[columnId];
      if (sameValue(before, value) && typeof before === typeof value) continue;
      ops.push({ t: 'cell', rowId: row.__rowIdx, columnId, before, after: value });
    }
    this.commit(state, ops);
  }

  /** Apply a formatting edit to every cell of a selection. Toggles go by the active cell. */
  applyStyle(sheetName: string, selection: XlsxSelection, edit: StyleEdit | { kind: 'bold' | 'italic' | 'underline' | 'strike'; value?: undefined }): void {
    const state = this.state(sheetName);
    if (!state || !selection.rowIds.length || !selection.columnIds.length) return;
    let resolved = edit as StyleEdit;
    if ((edit.kind === 'bold' || edit.kind === 'italic' || edit.kind === 'underline' || edit.kind === 'strike') && edit.value === undefined) {
      const { rowId = selection.rowIds[0] as RowId, columnId = selection.columnIds[0] as string } = selection.activeCell ?? {};
      resolved = { kind: edit.kind, value: !styleHas(state.styleAt(rowId, columnId), edit.kind) };
    }
    const edited = shared((style) => applyStyleEdit(style, resolved));
    this.restyle(state, selection.rowIds.flatMap((rowId) => selection.columnIds.map((columnId) => ({ rowId, columnId, edit: edited }))));
  }
  private restyle(state: SheetState, cells: readonly Restyling[], others: Op[] = []): void {
    const changes: StyleChange[] = [];
    for (const { rowId, columnId, edit } of cells) {
      const key = cellKey(rowId, columnId);
      const before = state.styles.get(key);
      const after = state.ownStyle(rowId, columnId, edit(state.styleAt(rowId, columnId)));
      if (before !== after) changes.push({ key, before, after });
    }
    this.commit(state, [...(changes.length ? [{ t: 'styles' as const, cells: changes }] : []), ...others]);
  }

  /**
   * Give cells the formatting that others have, on this sheet or another.
   * Cells go by column and sheet row, both from zero.
   */
  copyFormats(sheetName: string, cells: CellMoves, from = sheetName): void {
    const [state, source] = [this.state(sheetName), this.state(from)];
    if (state && source) this.restyle(state, this.placesOf(state, cells.map(({ from: old, to }) => [to, this.lookOf(source, old)])));
  }

  /**
   * Tell the document that cells whose values are elsewhere now were moved
   * there. Their formatting and notes go along, and what refers to them follows:
   * formulas on all sheets, defined names and charts.
   */
  moveCells(sheetName: string, cells: CellMoves): void {
    const state = this.state(sheetName);
    if (!state || !cells.length) return;
    const isThere = new Set(cells.map(({ to }) => `${to.row}:${to.col}`));
    const left = cells.filter(({ from }) => !isThere.has(`${from.row}:${from.col}`));
    const looks = this.placesOf(state, [
      ...left.map(({ from }): [Spot, undefined] => [from, undefined]),
      ...cells.map(({ from, to }): [Spot, XlsxCellStyle | undefined] => [to, this.lookOf(state, from)]),
    ]);
    const keyOf = ({ row, col }: Spot) => cellKey(row - state.offset, state.columns[col]?.columnId ?? '');
    const newPlaces = new Map(cells.map(({ from, to }) => [keyOf(from), to]));
    const covered = new Set(cells.map(({ to }) => keyOf(to)));
    const notes = state.notes.flatMap((note) => {
      const key = cellKey(note.rowId, note.columnId);
      const to = newPlaces.get(key);
      return to ? [{ ...note, rowId: to.row - state.offset, columnId: state.columns[to.col]?.columnId ?? note.columnId }] : covered.has(key) ? [] : [note];
    });
    this.restyle(state, looks, state.notes.some((note, i) => note !== notes[i]) ? [{ t: 'notes', size: { rowCount: state.lastRow, columnCount: state.columns.length }, before: state.notes, after: notes }] : []);
    this.openBatch();
    this.changeWorkbook(sheetName, { kind: 'cells', cells });
  }
  private lookOf(state: SheetState, { row, col }: Spot): XlsxCellStyle | undefined {
    const columnId = state.columns[col]?.columnId;
    return columnId === undefined ? undefined : state.styleAt(row - state.offset, columnId);
  }
  private placesOf(state: SheetState, cells: ReadonlyArray<readonly [Spot, XlsxCellStyle | undefined]>): Restyling[] {
    return cells.flatMap(([{ row, col }, style]) => {
      const columnId = state.columns[col]?.columnId;
      return columnId === undefined || !state.rows[row - state.offset] ? [] : [{ rowId: row - state.offset, columnId, edit: () => style }];
    });
  }

  /**
   * Apply a border command to the selected cells. `outside` and `inside` are
   * resolved per cell from its position in the selection. Undoable and written
   * back to the workbook on export.
   */
  applyBorders(sheetName: string, { rowIds, columnIds }: XlsxSelection, opts: BorderOptions): void {
    const state = this.state(sheetName);
    if (!state) return;
    const rows = rowIds.filter((id) => state.rowIndexOf(id) >= 0);
    const columns = columnIds.filter((id) => state.columnIndex.has(id));
    // One per place in the selection: a corner, an edge, inside.
    const edits = new Map<string, EditStyle>();
    this.restyle(state, rows.flatMap((rowId, r) => columns.map((columnId, c) => {
      const edge = { top: r === 0, bottom: r === rows.length - 1, left: c === 0, right: c === columns.length - 1 };
      const place = Object.values(edge).join();
      let edit = edits.get(place);
      if (!edit) {
        const sides = borderSidesForCell(opts, edge);
        edits.set(place, edit = shared((style) => applyBorderSides(style, sides)));
      }
      return { rowId, columnId, edit };
    })));
  }

  /**
   * Whether the selected cells are next to each other on the sheet, so that they
   * can be merged. In a sorted or filtered grid they may only look like it.
   */
  canMerge(sheetName: string, { rowIds, columnIds }: XlsxSelection): boolean {
    const state = this.state(sheetName);
    const box = state?.bounds({ rowIds, columnIds });
    if (!state || !box || (box.top === box.bottom && box.left === box.right)) return false;
    const [rows, columns] = [new Set(rowIds.map(Number)), new Set(columnIds)];
    // Hidden ones in between are part of the block.
    for (let row = box.top; row <= box.bottom; row++) if (!rows.has(row) && !state.worksheet.findRow(row + 1 + state.offset)?.hidden) return false;
    return state.columns.slice(box.left, box.right + 1).every(({ columnId, defaultVisible }) => columns.has(columnId) || defaultVisible === false);
  }

  /**
   * Merge the selected cells into one block, if they are next to each other. Like
   * Excel, only the first value is kept; the other cells are cleared (undoably).
   */
  mergeCells(sheetName: string, selection: XlsxSelection): void {
    const state = this.state(sheetName);
    const box = state?.bounds(selection);
    if (!state || !box || !this.canMerge(sheetName, selection)) return;
    const { top, left, bottom, right } = box;
    const anchor = state.columns[left]?.columnId ?? '';
    const merge: IMergedCell = {
      rowId: top,
      columnId: anchor,
      ...(bottom > top ? { rowSpan: bottom - top + 1 } : {}),
      ...(right > left ? { colSpan: right - left + 1 } : {}),
    };
    const ops: Op[] = [{ t: 'merges', before: state.merges, after: [...state.merges.filter((m) => !intersects(state.boundsOf(m), box)), merge] }];
    const filled = state.rows.slice(top, bottom + 1).flatMap((row, r) => state.columns.slice(left, right + 1).flatMap(({ columnId }) =>
      isBlank(row[columnId]) ? [] : [{ rowId: top + r, columnId, before: row[columnId] }]));
    const [first] = filled;
    if (first && (first.rowId !== top || first.columnId !== anchor)) ops.push({ t: 'cell', rowId: top, columnId: anchor, before: state.rows[top]?.[anchor], after: first.before });
    for (const cell of filled) if (cell.rowId !== top || cell.columnId !== anchor) ops.push({ t: 'cell', ...cell, after: '' });
    this.commit(state, ops);
  }

  /** Remove every merge that intersects the selection. */
  unmergeCells(sheetName: string, selection: XlsxSelection): void {
    const state = this.state(sheetName);
    const box = state?.bounds(selection);
    if (!state || !box) return;
    const kept = state.merges.filter((m) => !intersects(state.boundsOf(m), box));
    if (kept.length === state.merges.length) return;
    this.commit(state, [{ t: 'merges', before: state.merges, after: kept }]);
  }

  /** Replace the sheet's cell notes (the grid's onCellNotesChange lands here). Undoable. */
  setNotes(sheetName: string, notes: ICellNote[]): void {
    const state = this.state(sheetName);
    if (!state || notes === state.notes) return;
    const size = { rowCount: state.lastRow, columnCount: state.columns.length };
    this.commit(state, [{ t: 'notes', size, before: state.notes, after: notes }]);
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
    if (count > 0 && (length + count > (isRow ? MAX_ROW - offset : MAX_COLUMN) || !source.hasRoom(axis, count))) throw new RangeError('Structure edit exceeds Excel worksheet limits');

    this.closeBatch();
    this.changeWorkbook(sheetName, { kind: 'shift', axis, index, count });
  }
  private changeWorkbook(sheetName: string, change: StructureChange): void {
    const step: StructureStep = { sheetName, change, number: 0, before: this.snapshot(), after: new Map() };
    this.takeStep(step);
    step.after = this.edits();
    this.history.push([{ sheetName, op: { t: 'structure', step } }]);
    this.emit();
  }

  private edits(): Map<string, SheetEdits> {
    return new Map([...this.sheets].map(([name, state]) => [name, state.edits()]));
  }
  private snapshot(): DocumentSnapshot {
    return { from: this.lastStep, workbook: this.current, since: this.since, sheets: this.edits(), extents: new Map(this.extents) };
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
  private undoStep({ before, sheetName, change }: StructureStep): void {
    const views = [...this.sheets.values()].map((state) => ({ name: state.name, headerPromoted: state.source.formatting.headerPromoted, view: state.viewEdits() }));
    this.goBack(before);
    for (const { name, headerPromoted, view } of views) {
      if (!view.widths.length && !view.heights.length && !view.frozen) continue;
      const state = this.sheets.get(name) ?? this.reopen(name, headerPromoted);
      state.setView(change.kind === 'shift' && name.toLowerCase() === sheetName.toLowerCase() ? moveView(view, change.axis, change.index, -change.count) : view);
      this.sheets.set(name, state);
    }
    before.workbook = undefined;
    this.dropWorkbooks();
  }
  private goBack(before: DocumentSnapshot): void {
    const { from, sheets, extents } = before;
    if (before.workbook || !from) {
      this.current = before.workbook ?? this.workbook;
      this.since = before.workbook && before.since;
      this.sheets.clear();
    } else {
      this.goBack(from.before);
      this.perform(from);
      before.workbook = this.current;
      before.since = this.since;
    }
    this.extents = new SheetMap(extents);
    for (const name of [...this.sheets.keys()]) if (!sheets.has(name)) this.sheets.delete(name);
    for (const [name, edits] of sheets) {
      const state = this.sheets.get(name) ?? this.reopen(name, edits.headerPromoted);
      state.redo(edits);
      this.sheets.set(name, state);
    }
    this.lastStep = from;
    this.dropCalculator();
  }

  /** The first row stays the column names, or stays data, whatever it now looks like. */
  private reopen(name: string, headerPromoted: boolean): SheetState {
    const sheet = this.current.getWorksheet(name) as Worksheet;
    return runThrough(SheetState.open(sheet, sheetToGridData(sheet, { ...this.options, headerRow: headerPromoted ? 'header' : 'none' }, this.sizeFor(sheet))));
  }

  private perform({ sheetName, change, after }: StructureStep): void {
    const { offset, rows, columns } = this.sheets.get(sheetName) as SheetState;
    const { workbook, isEdited } = this.write();
    const upToDate = change.kind === 'shift' ? this.calculator?.keepResults(workbook, isEdited) : undefined;
    this.current = workbook;
    this.since = undefined;
    this.dropCalculator();
    const worksheet = this.current.getWorksheet(sheetName) as Worksheet;
    const size = { rowCount: rows.length + offset, columnCount: columns.length };
    if (change.kind === 'cells') {
      const inFile = ({ row, col }: { row: number; col: number }) => ({ row: row + 1, col: col + 1 });
      worksheet.followCells(change.cells.map(({ from, to }) => ({ from: inFile(from), to: inFile(to) })));
    } else {
      const { axis, index, count } = change;
      const isRow = axis === 'row';
      const at = index + 1 + (isRow ? offset : 0);
      if (upToDate) this.since = { upToDate, shift: { sheet: worksheet.name, axis, index: at - 1, count } };
      if (!isRow) count > 0 ? worksheet.insertColumns(at, count) : worksheet.deleteColumns(at, -count);
      else if (count < 0) worksheet.deleteRows(at, -count);
      else worksheet.insertRows(at, Array.from({ length: count }, () => []));
      size[isRow ? 'rowCount' : 'columnCount'] += count;
    }
    this.extents.set(sheetName, size);
    // References to the sheet changed on the others too.
    for (const [key, { name, source: { formatting }, layout }] of [...this.sheets]) {
      const state = this.reopen(name, formatting.headerPromoted);
      if (change.kind === 'cells' || name !== sheetName) state.layout = layout;
      const edits = after.get(key);
      if (edits) state.redo(edits, true);
      this.sheets.set(key, state);
    }
  }

  /** Replace validation rules; changes are undoable and exported as Excel validations. */
  setDataValidations(sheetName: string, rules: IDataValidationRule<SheetRow>[]): void {
    const state = this.state(sheetName);
    if (!state || rules === state.dataValidations) return;
    const size = { rowCount: state.lastRow, columnCount: state.columns.length };
    const before = state.dataValidations === state.source.dataValidations ? undefined : state.dataValidations;
    this.commit(state, [{ t: 'validations', size, before, after: rules }]);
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
    const index = state ? state.rowIndexOf(rowId) : -1;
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

  /** After undoing an insert the sheet is as short as it was then, and what follows can have been typed further down. */
  private makeRoomFor(sheetName: string, rowId: number, columnId: string): void {
    const state = this.sheets.get(sheetName);
    if (state && (rowId >= state.rows.length || !state.columnIndex.has(columnId))) {
      this.makeRoom(sheetName, { rowCount: rowId + state.offset + 1, columnCount: columnLetterToIndex(columnId) + 1 });
    }
  }
  private replay(entries: readonly HistoryEntry[] | null | undefined, direction: 'before' | 'after'): void {
    if (!entries) return;
    const copied = new Set<SheetState>();
    for (const { sheetName, op } of entries) {
      // A structure snapshot predates sheets first opened after that edit.
      const current = this.state(sheetName);
      if (!current) continue;
      if (op.t === 'cell') this.makeRoomFor(sheetName, op.rowId, op.columnId);
      if ((op.t === 'notes' || op.t === 'validations') && (op.size.rowCount > current.lastRow || op.size.columnCount > current.columns.length)) {
        this.extendSheet(sheetName, current, op.size);
      }
      const state = this.sheets.get(sheetName);
      if (!state) continue;
      if (!copied.has(state)) {
        copied.add(state);
        state.rows = state.rows.slice();
      }
      this.applyOp(state, op, direction);
    }
    this.calculate(entries);
    this.emit();
  }

  // ---- Export ------------------------------------------------------------------

  /**
   * The workbook to save: a copy with every opened sheet's edits written back.
   * Formulas are written as formulas with the latest known result.
   */
  toWorkbook(): Workbook {
    if (this.isEdited()) runThrough(this.calculated.openAll());
    return this.finish();
  }

  /** The .xlsx file, made without holding up the page. */
  async toBlob(options?: { signal?: AbortSignal }): Promise<Blob> {
    if (this.isEdited()) await this.loadFunctions();
    // Sheets that nobody opened can depend on a change too.
    while (this.isEdited()) {
      const calculator = this.calculated;
      await runInTurns(calculator.openAll(), options?.signal);
      if (this.calculator === calculator) break;
    }
    return saveXlsx(this.finish(), options);
  }

  /** Whether a value or a merged block anywhere isn't what the file has. One can change a formula on any sheet, and so can a row that is gone. */
  private isEdited(): boolean {
    return this.current !== this.workbook || [...this.sheets.values()].some((state) => state.hasNewMerges || state.changedCells().length > 0);
  }
  private finish(): Workbook {
    // The export is a copy. Keep the processed source parts for the next edit as well.
    this.current.source?.applyMoves?.(this.current);
    const { workbook, isEdited } = this.write();
    this.calculated.writeTo(workbook, isEdited);
    // Excel knows functions that this doesn't.
    if (isEdited) workbook.calcProperties.fullCalcOnLoad = true;
    return workbook;
  }
  /** A copy of the workbook with the edits, but not what formulas come to now. */
  private write(): { workbook: Workbook; isEdited: boolean } {
    const workbook = copyForExport(this.current);
    let isEdited = this.current !== this.workbook;
    for (const state of this.sheets.values()) {
      const sheet = workbook.getWorksheet(state.name);
      if (!sheet) continue;
      const changed = this.writeValues(state, sheet);
      if (changed.length || state.hasNewMerges) isEdited = true;
      this.writeFormatting(state, sheet);
      for (const { cell, isKept } of changed) {
        // This is how Excel marks text that somebody typed with an apostrophe.
        if (isKept !== (cell.style.quotePrefix === true)) cell.style = { ...cell.style, quotePrefix: isKept || undefined };
      }
    }
    return { workbook, isEdited };
  }

  /** Save as a downloaded .xlsx (browser only), or as .xlsm when the workbook has macros. */
  async download(filename = 'workbook.xlsx'): Promise<void> {
    const blob = await this.toBlob();
    triggerBlobDownload(blob, fittingName(filename, blob.type));
  }

  /** Write changed merges and values. Returns the cells with other values, and whether they have text that would be a formula without its mark. */
  private writeValues(state: SheetState, sheet: Worksheet): Array<{ cell: Cell; isKept: boolean }> {
    const { offset } = state;
    const { merges } = sheet.content;
    const [mergesBefore, mergesNow] = [new Set(state.source.formatting.merges), new Set(state.merges)];
    const changedMerges = (list: Iterable<IMergedCell>, kept: ReadonlySet<IMergedCell>) => [...list].filter((merge) => !kept.has(merge)).map((merge) => state.boundsOf(merge))
      .filter(({ top, left }) => top >= 0 && left >= 0).map(({ top, left, bottom, right }) => ({ top: top + 1 + offset, bottom: bottom + 1 + offset, left: left + 1, right: right + 1 }));
    // Values go in between: cells of a block that is gone can have one, and a new block empties the cells it covers.
    for (const range of changedMerges(mergesBefore, mergesNow)) merges.removeCrossing(range);
    const changes = state.changedCells().map(({ row, col, columnId }) => ({ cell: sheet.getCell(row + 1 + offset, col + 1), value: state.rows[row]?.[columnId], formula: state.formulaAt(row, columnId) }));
    // What an array formula filled goes with it. It comes first, as somebody can have put something there.
    for (const { cell } of changes) {
      const block = isCalculated(cell.stored) ? arrayBlock(cell.stored) : undefined;
      if (block) sheet.content.clearArrayChildren(block);
    }
    // An array formula gives up its block when somebody put something in there. Nothing is to fill the block again.
    const isInside = ({ row, col }: Cell, { anchorRow, anchorCol, endRow, endCol }: ISpillRange) => row > anchorRow && row <= endRow + 1 && col > anchorCol && col <= endCol + 1;
    for (const range of state.source.arrayRanges ?? []) {
      const anchor = sheet.findCell(range.anchorRow + 1, range.anchorCol + 1);
      const inside = changes.filter(({ cell }) => isInside(cell, range));
      if (!anchor || !isCalculated(anchor.stored) || inside.some(({ cell }) => cell === anchor) || inside.every(({ value }) => isBlank(value))) continue;
      sheet.content.clearArrayChildren({ top: range.anchorRow + 1, left: range.anchorCol + 1, bottom: range.endRow + 1, right: range.endCol + 1 });
      anchor.stored = anchor.stored.with({ array: anchor.address });
    }
    const formulas = new FileFormulas(sheet);
    for (const { cell, value, formula } of changes) {
      // A covered cell has no value of its own, and setting one would go to the block's first cell.
      // The grid doesn't show a block that starts in the header row, so there people can fill in the rest.
      if (cell.master !== cell) {
        if (cell.master.row > offset || isBlank(value)) continue;
        merges.removeCrossing({ top: cell.row, bottom: cell.row, left: cell.col, right: cell.col });
      }
      // The grid shows a link's text only, so nobody would see that new text still leads to the old address.
      cell.hyperlink = undefined;
      // The block changes above already account for edits, including those replayed by undo and redo.
      // Excel can't open a file with a formula it can't parse, such as one somebody didn't finish.
      if (formula !== undefined) cell.setCachedValue(formulas.write(formula, cell.row, cell.col));
      else cell.setCachedValue(isKeptText(value) ? value.slice(1) : cellInput(value));
    }
    for (const range of changedMerges(mergesNow, mergesBefore)) {
      // One the grid can't show, such as a block that starts in the header row.
      merges.removeCrossing(range);
      clearCells(sheet, range);
      merges.add(range);
    }
    return changes.map(({ cell, value }) => ({ cell, isKept: isKeptText(value) }));
  }

  private writeFormatting(state: SheetState, sheet: Worksheet): void {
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
      writeDataValidations(sheet, state.dataValidations, { firstRowNumber: state.source.firstRowNumber, rowCount: state.rows.length, columnCount: state.columns.length }, state.rows);
    }
    if (state.notes !== state.initialNotes) writeSheetNotes(state.initialNotes, state.notes, (rowId, columnId) => cellAt(cellKey(rowId, columnId)));
    if (state.freezeEdited) this.writeFreeze(state, sheet);
  }

  private writeFreeze({ frozen, columns, offset }: SheetState, sheet: Worksheet): void {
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

/** Sizes and frozen panes after rows or columns came or went. */
function moveView({ widths, heights, frozen }: SheetView, axis: StructureAxis, at: number, count: number): SheetView {
  const follow = (sizes: SheetView['widths']) => sizes.flatMap(([index, size]) => {
    const next = moveIndex(index, at, count);
    return next === undefined ? [] : [[next, size] as const];
  });
  const side = axis === 'row' ? 'rows' : 'columns';
  return {
    widths: axis === 'col' ? follow(widths) : widths,
    heights: axis === 'row' ? follow(heights) : heights,
    frozen: frozen && { ...frozen, [side]: frozen[side] && (moveSpan(1, frozen[side], at + 1, count)?.[1] ?? 0) },
  };
}

/** Empty a block except for its first cell. */
function clearCells(sheet: Worksheet, { top, left, bottom, right }: Range): void {
  for (const { cells, number } of sheet.content.rows.within(top, bottom)) {
    for (const cell of cells.slice(left - 1, right)) {
      if (cell && cell.stored !== null && (number > top || cell.col > left)) cell.setCachedValue(null);
    }
  }
}
