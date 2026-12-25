/**
 * useFormulaEngine  -  React hook for integrating the formula engine with the grid.
 *
 * Creates a FormulaEngine when the `formulas` prop is true, and bridges grid
 * data and formula coordinates. The code of the engine is loaded for the first
 * grid that has `formulas`. Until it is there (see `isLoading`), the formulas
 * are kept, can be edited, and have no results.
 *
 * Coordinates are sheet coordinates: `col` indexes `flatColumns` and `row`
 * indexes `items` (OGrid passes the full data, not the sorted/filtered page).
 */

import { useRef, useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { IHostFormulaEngine } from '../types';
import {
  createGridDataAccessor,
  getCellValue,
  type IGridDataAccessor,
  type IFormulaFunction,
  type IFormulaLimits,
  type IRecalcResult,
  type IAuditEntry,
  type IAuditTrail,
  type ISpillRange,
  type IDetachedEvaluationOptions,
} from '@alaarab/ogrid-core';
import type { IColumnDef } from '@alaarab/ogrid-core';
import { FormulaError } from '@alaarab/ogrid-core/formula';
import { formulaEngineModule, WaitingFormulas, type FormulaEngineModule, type GridFormulaEngine } from './formulaEngineModule';
import { useLatestRef } from './useLatestRef';

export interface UseFormulaEngineParams<T> {
  /** Enable formula support. */
  formulas?: boolean;
  /** Grid data items. Row N of a formula reference is `items[N]`. */
  items: T[];
  /** Flat leaf columns (for mapping column index ↔ columnId). */
  flatColumns: IColumnDef<T>[];
  /** Initial formulas to load. */
  initialFormulas?: Array<{ col: number; row: number; formula: string }>;
  /** Called when the code of the formula engine can't be loaded. Without it the error goes to the console. */
  onError?: (error: unknown) => void;
  /** Called when recalculation produces cascading updates. */
  onFormulaRecalc?: (result: IRecalcResult) => void;
  /** Custom formula functions. Memoize the object: a new one rebuilds the engine. */
  formulaFunctions?: Record<string, IFormulaFunction>;
  /** Named ranges: name  to  cell/range reference string. */
  namedRanges?: Record<string, string>;
  /** Per-formula resource limits. Memoize the object: a changed one rebuilds the engine. */
  formulaLimits?: IFormulaLimits;
  /** Sheet accessors for cross-sheet references. Pass a new accessor when a sheet's data changes. */
  sheets?: Record<string, IGridDataAccessor>;
  /** Full local worksheet access, supplementing loaded rows and columns. */
  formulaDataAccessor?: IGridDataAccessor;
  /**
   * Treat a data value that is a string starting with '=' as that cell's
   * formula. Every such cell is loaded when the engine starts, and after that
   * the engine follows the data: a cell whose value changes to formula text
   * gets that formula, and one whose value changes from formula text to
   * anything else loses its formula. OGrid turns this on when the host owns
   * undo (`onUndo`), because the host's history then restores formulas by
   * writing their text back into the data.
   */
  formulasFromData?: boolean;
  /**
   * Whether a sheet row is hidden; SUBTOTAL 101-111 leave hidden rows out.
   * A new function recalculates every formula, so pass a stable one that
   * changes only when the hidden rows (or `items`) do.
   */
  isRowHidden?: (row: number) => boolean;
  /** Whether a filter hides a sheet row (SUBTOTAL 1-11 as well). */
  isRowFiltered?: (row: number) => boolean;
  /** Merge occupancy in sheet coordinates; every cell in a merge blocks spills. */
  isCellMerged?: (col: number, row: number) => boolean;
  /** The sheet the items are of. Each one has formulas of its own. */
  activeSheet?: string;
  /** Switching backends discards the formulas typed over the previous one's rows. */
  sourceGeneration?: number;
  /** Rows of the sheet above the data, which are holes in `items`. The last one has the column names. */
  rowsAbove?: number;
}

export interface UseFormulaEngineResult {
  /** Get the formula engine's computed value for a cell coordinate. */
  getFormulaValue: (col: number, row: number) => unknown;
  /** Successful spill containing the cell, including its editable anchor. */
  getSpillRange: (col: number, row: number) => ISpillRange | undefined;
  /** Check if a cell has a formula. */
  hasFormula: (col: number, row: number) => boolean;
  /** Get the formula string for a cell. */
  getFormula: (col: number, row: number) => string | undefined;
  /** Set or clear a formula for a cell. Triggers recalculation. */
  setFormula: (col: number, row: number, formula: string | null) => void;
  /**
   * Notify the engine that a non-formula cell value changed. Dependents
   * recalculate after the next render, against the data that render receives,
   * so they see the new value even when the data owner applies it with setState.
   */
  onCellChanged: (col: number, row: number) => void;
  /** Batch form of `onCellChanged`. */
  onCellsChanged: (cells: ReadonlyArray<{ col: number; row: number }>) => void;
  /** Get all cells that a cell depends on (deep, transitive). */
  getPrecedents: (col: number, row: number) => IAuditEntry[];
  /** Get all cells that depend on a cell (deep, transitive). */
  getDependents: (col: number, row: number) => IAuditEntry[];
  /** Get full audit trail for a cell. */
  getAuditTrail: (col: number, row: number) => IAuditTrail | null;
  /** Every formula the engine holds (sheet coordinates). */
  getAllFormulas: () => Array<{ col: number; row: number; formula: string }>;
  /** Replace every formula with `formulas` and recalculate (structure edits and their undo). */
  loadFormulas: (formulas: Array<{ col: number; row: number; formula: string }>) => void;
  /**
   * An evaluator for formulas stored in no cell (conditional format rules),
   * reading current values; see FormulaEngine.createDetachedEvaluator.
   * Undefined when formulas are off.
   */
  createDetachedEvaluator: (options?: IDetachedEvaluationOptions) => ((formula: string, anchor: { col: number; row: number }, cell: { col: number; row: number }) => unknown) | undefined;
  /** Names of ranges in capitals, for code that looks for cells in the text of formulas. */
  names?: ReadonlySet<string>;
  /** Whether formula support is active. */
  enabled: boolean;
  /** Formulas are waiting for the engine. A failed load ends the wait and returns errors for formula cells. */
  isLoading?: boolean;
  /** Changes when formula cells do without a call of `onFormulaRecalc`: while there is no engine yet, and when it is replaced. */
  revision?: number;
}

const NOOP_RESULT: UseFormulaEngineResult = {
  getFormulaValue: () => undefined,
  getSpillRange: () => undefined,
  hasFormula: () => false,
  getFormula: () => undefined,
  setFormula: () => {},
  onCellChanged: () => {},
  onCellsChanged: () => {},
  getPrecedents: () => [],
  getDependents: () => [],
  getAuditTrail: () => null,
  getAllFormulas: () => [],
  loadFormulas: () => {},
  createDetachedEvaluator: () => undefined,
  enabled: false,
};

const NO_SHEETS: Record<string, IGridDataAccessor> = {};

function shallowEqual(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  const ra = a as Record<string, unknown> | undefined;
  const rb = b as Record<string, unknown> | undefined;
  const aKeys = Object.keys(ra ?? {});
  if (aKeys.length !== Object.keys(rb ?? {}).length) return false;
  for (const key of aKeys) {
    if (ra?.[key] !== rb?.[key]) return false;
  }
  return true;
}

function isFormulaText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 1 && value.startsWith('=');
}

/** Above this many formula changes in one data update, reload the engine in bulk. */
const BULK_ADOPT_THRESHOLD = 32;

/**
 * Bring the engine's formulas in line with the formula text in `items`.
 * With `prevItems`, only rows whose object changed are compared cell by cell;
 * without it (a fresh engine) every cell is scanned.
 */
function adoptDataFormulas<T>(
  engine: GridFormulaEngine,
  owned: Map<number, Set<number>>,
  prevItems: T[] | null,
  items: T[],
  flatColumns: IColumnDef<T>[],
  accessor: IGridDataAccessor,
): IRecalcResult {
  const set: Array<{ col: number; row: number; formula: string | null }> = [];
  // Rows can disappear entirely, and a new set of columns cannot read the
  // old row's fields. Only retire formulas that came from host data.
  for (const [row, columns] of owned) {
    if (items[row] !== undefined) continue;
    for (const col of columns) if (engine.hasFormula(col, row)) set.push({ col, row, formula: null });
    owned.delete(row);
  }
  for (let row = 0; row < items.length; row++) {
    const item = items[row];
    if (item === undefined || prevItems?.[row] === item) continue;
    const previous = owned.get(row);
    let next: Set<number> | undefined;
    for (let col = 0; col < flatColumns.length; col++) {
      const colDef = flatColumns[col];
      if (colDef === undefined) continue;
      const value = getCellValue(item, colDef);
      if (isFormulaText(value)) {
        previous?.delete(col);
        next ??= new Set();
        next.add(col);
        if (engine.getFormula(col, row) !== value) set.push({ col, row, formula: value });
      }
    }
    if (previous) for (const col of previous) if (engine.hasFormula(col, row)) set.push({ col, row, formula: null });
    if (next) owned.set(row, next);
    else if (previous) owned.delete(row);
  }
  if (set.length === 0) return { updatedCells: [] };
  if (set.length > BULK_ADOPT_THRESHOLD) {
    const merged = new Map<string, { col: number; row: number; formula: string }>();
    for (const f of engine.getAllFormulas()) merged.set(`${f.col}:${f.row}`, f);
    for (const f of set) {
      const key = `${f.col}:${f.row}`;
      if (f.formula === null) merged.delete(key);
      else merged.set(key, { col: f.col, row: f.row, formula: f.formula });
    }
    return engine.loadFormulas(Array.from(merged.values()), accessor);
  }
  const updatedCells: IRecalcResult['updatedCells'] = [];
  let result: IRecalcResult = { updatedCells };
  for (const f of set) {
    const oldValue = engine.getValue(f.col, f.row);
    result = engine.setFormula(f.col, f.row, f.formula, accessor);
    updatedCells.push(...result.updatedCells);
    // A different formula may have the same result. The document still needs
    // its current cache after invalidating the previous formula's output.
    if (f.formula && !result.updatedCells.some(cell => cell.col === f.col && cell.row === f.row)) {
      updatedCells.push({ cellKey: `${f.col},${f.row}`, col: f.col, row: f.row, oldValue, newValue: engine.getValue(f.col, f.row) });
    }
  }
  return { ...result, updatedCells };
}

/**
 * The cells that differ between two versions of the data. Undefined when they
 * are too many to look for, compared with calculating every formula again.
 */
function changedCells<T>(before: T[], after: T[], columns: IColumnDef<T>[], formulaCount: number): Array<{ col: number; row: number }> | undefined {
  if (before.length !== after.length) return undefined;
  const rows: number[] = [];
  const maxRows = Math.max(100, (formulaCount * 4) / Math.max(1, columns.length));
  for (let row = 0; row < after.length; row++) {
    if (before[row] !== after[row] && rows.push(row) > maxRows) return undefined;
  }
  return rows.flatMap((row) => columns.flatMap((column, col) => {
    const [old, item] = [before[row], after[row]];
    const isSame = old !== undefined && item !== undefined && sameValue(getCellValue(old, column), getCellValue(item, column));
    return isSame ? [] : [{ col, row }];
  }));
}

/** Read a formula engine that the host runs. The host changes it, with the edits the grid reports. */
export function readHostFormulaEngine({ engine, accessor, sheet }: Pick<IHostFormulaEngine, 'engine' | 'accessor' | 'sheet'>, names?: ReadonlySet<string>): UseFormulaEngineResult {
  return {
    ...NOOP_RESULT,
    getFormulaValue: (col, row) => engine.getValue(col, row, sheet),
    getSpillRange: (col, row) => engine.getSpillRange(col, row, sheet),
    hasFormula: (col, row) => engine.hasFormula(col, row, sheet),
    getFormula: (col, row) => engine.getFormula(col, row, sheet),
    getPrecedents: (col, row) => engine.getPrecedents(col, row, sheet),
    getDependents: (col, row) => engine.getDependents(col, row, sheet),
    getAuditTrail: (col, row) => engine.getAuditTrail(col, row, sheet),
    getAllFormulas: () => engine.getAllFormulas().filter((formula) => isSameSheet(formula.sheet, sheet)),
    createDetachedEvaluator: (options) => engine.createDetachedEvaluator(accessor, { ...options, home: sheet }),
    names,
    enabled: true,
  };
}

const isSameSheet = (a: string | undefined, b: string | undefined) => a?.toUpperCase() === b?.toUpperCase();

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof FormulaError && b instanceof FormulaError) return a.type === b.type;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return false;
}

type EngineSettings = Pick<UseFormulaEngineParams<unknown>, 'formulaFunctions' | 'namedRanges' | 'formulaLimits'> & { module: FormulaEngineModule | null };

function createEngine({ module, formulaFunctions, namedRanges, formulaLimits }: EngineSettings, hasFailed: boolean): GridFormulaEngine {
  return module ? new module.FormulaEngine({ customFunctions: formulaFunctions, namedRanges, limits: formulaLimits }) : new WaitingFormulas(hasFailed);
}

interface SheetEngine {
  engine: GridFormulaEngine;
  /** What it was built with: functions and named ranges are read at parse time. */
  settings: EngineSettings;
  /** Whether it had its turn to load the initial formulas, and which those were. */
  isLoaded: boolean;
  initial?: string;
  dataFormulas?: Map<number, Set<number>>;
}

/** The names of ranges as formulas are searched for them. */
export function namedRangeNames(namedRanges: Record<string, string> | undefined): ReadonlySet<string> | undefined {
  return namedRanges && new Set(Object.keys(namedRanges).map((name) => name.toUpperCase()));
}

export function useFormulaEngine<T>(
  params: UseFormulaEngineParams<T>
): UseFormulaEngineResult {
  const {
    formulas,
    items,
    flatColumns,
    initialFormulas,
    onFormulaRecalc,
    onError,
    formulaFunctions,
    namedRanges,
    formulaLimits,
    sheets,
    formulasFromData = false,
    isRowHidden,
    isRowFiltered,
    isCellMerged,
    formulaDataAccessor,
    activeSheet = '',
    rowsAbove = 0,
  } = params;

  // Refs for stable access in callbacks
  const itemsRef = useLatestRef(items);
  const flatColumnsRef = useLatestRef(flatColumns);
  const onFormulaRecalcRef = useLatestRef(onFormulaRecalc);
  const isRowHiddenRef = useLatestRef(isRowHidden);
  const isRowFilteredRef = useLatestRef(isRowFiltered);
  const isCellMergedRef = useLatestRef(isCellMerged);
  const formulaDataAccessorRef = useLatestRef(formulaDataAccessor);

  const [revision, setRevision] = useState(0);
  const hasFailedRef = useRef(false);
  const module = formulaEngineModule.useModule(!!formulas, (error) => {
    hasFailedRef.current = true;
    for (const { engine } of enginesRef.current.values()) if (engine instanceof WaitingFormulas) engine.fail();
    setRevision((count) => count + 1);
    if (onError) onError(error);
    else console.error('[ogrid] the formula engine could not be loaded', error);
  });

  // One engine for each sheet that was shown, made when it is needed.
  const enginesRef = useRef(new Map<string, SheetEngine>());
  const sourceRef = useRef(params.sourceGeneration);
  if (sourceRef.current !== params.sourceGeneration) {
    sourceRef.current = params.sourceGeneration;
    enginesRef.current.clear();
  }
  const currentRef = useRef<SheetEngine | null>(null);
  const engineRef = useRef<GridFormulaEngine | null>(null);
  if (!formulas) {
    enginesRef.current.clear();
    currentRef.current = null;
  } else if (!enginesRef.current.has(activeSheet) || currentRef.current !== enginesRef.current.get(activeSheet)) {
    // With formulas in the data, an engine that missed changes to it starts anew.
    if (formulasFromData) enginesRef.current.clear();
    const settings: EngineSettings = { module, formulaFunctions, namedRanges, formulaLimits };
    currentRef.current = enginesRef.current.get(activeSheet) ?? { engine: createEngine(settings, hasFailedRef.current), settings, isLoaded: false };
    enginesRef.current.set(activeSheet, currentRef.current);
  }
  engineRef.current = currentRef.current?.engine ?? null;
  const engine = engineRef.current;

  // Create a data accessor that bridges grid data  to  formula coordinates
  const createAccessor = useCallback(
    (): IGridDataAccessor => {
      const accessor = createGridDataAccessor(itemsRef.current, flatColumnsRef.current);
      const full = formulaDataAccessorRef.current;
      return {
        ...accessor,
        getCellValue: (col, row) => row >= rowsAbove && row < itemsRef.current.length && col < flatColumnsRef.current.length
          ? accessor.getCellValue(col, row) : full ? full.getCellValue(col, row) : row === rowsAbove - 1 ? flatColumnsRef.current[col]?.name : undefined,
        getRowCount: () => Math.max(accessor.getRowCount(), full?.getRowCount() ?? 0),
        getColumnCount: () => Math.max(accessor.getColumnCount(), full?.getColumnCount() ?? 0),
        isCellOccupied: full?.isCellOccupied,
        getFixedArray: full?.getFixedArray,
        isRowHidden: isRowHiddenRef.current,
        isRowFiltered: isRowFilteredRef.current,
        isCellMerged: (col, row) => !!(isCellMergedRef.current?.(col, row) || full?.isCellMerged?.(col, row)),
      };
    },
    [itemsRef, flatColumnsRef, isRowHiddenRef, isRowFilteredRef, isCellMergedRef, formulaDataAccessorRef, rowsAbove],
  );

  const reportedSpillsRef = useRef<ISpillRange[]>([]);
  const report = useCallback((result: IRecalcResult): void => {
    const previous = reportedSpillsRef.current;
    const next = result.spillRanges;
    const spillsChanged = next !== undefined && (previous.length !== next.length || next.some((range, i) => {
      const old = previous[i];
      return !old || old.anchorCol !== range.anchorCol || old.anchorRow !== range.anchorRow || old.endCol !== range.endCol || old.endRow !== range.endRow;
    }));
    if (next) reportedSpillsRef.current = next;
    if (result.updatedCells.length > 0 || spillsChanged) onFormulaRecalcRef.current?.(result);
    if (engineRef.current instanceof WaitingFormulas) setRevision((count) => count + 1);
  }, [onFormulaRecalcRef]);

  // Register sheet accessors. Tracks which engine they were registered on, so a
  // new engine (formulas toggled off and on, or rebuilt below) gets them too.
  const registeredSheetsRef = useRef<Record<string, IGridDataAccessor>>(NO_SHEETS);
  const sheetsEngineRef = useRef<GridFormulaEngine | null>(null);
  useLayoutEffect(() => {
    if (!engine) return;
    const prev = sheetsEngineRef.current === engine ? registeredSheetsRef.current : NO_SHEETS;
    const next = sheets ?? NO_SHEETS;
    sheetsEngineRef.current = engine;
    registeredSheetsRef.current = next;
    const changed: string[] = [];
    for (const name of Object.keys(prev)) {
      if (!(name in next)) {
        engine.unregisterSheet(name);
        changed.push(name);
      }
    }
    for (const [name, accessor] of Object.entries(next)) {
      if (prev[name] !== accessor) {
        engine.registerSheet(name, accessor);
        changed.push(name);
      }
    }
    // Formulas reading an added, replaced or removed sheet must recalculate.
    if (changed.length === 0) return;
    const accessor = createAccessor();
    const updatedCells: IRecalcResult['updatedCells'] = [];
    let result: IRecalcResult = { updatedCells };
    for (const name of changed) {
      result = engine.onSheetChanged(name, accessor);
      updatedCells.push(...result.updatedCells);
    }
    report({ ...result, updatedCells });
  }, [engine, sheets, createAccessor, report]);

  // Load initial formulas once per engine (so again after formulas are toggled
  // off and on). Those of one sheet are not for the next one.
  useLayoutEffect(() => {
    const current = currentRef.current;
    if (!engine || !initialFormulas || current?.engine !== engine || current.isLoaded) return;
    current.isLoaded = true;
    current.initial = JSON.stringify(initialFormulas);
    for (const other of enginesRef.current.values()) if (other !== current && other.initial === current.initial) return;
    report(engine.loadFormulas(initialFormulas, createAccessor()));
  }, [engine, initialFormulas, createAccessor, report]);

  // Engine that has calculated with the data as it is now.
  const syncedEngineRef = useRef<GridFormulaEngine | null>(null);
  // The engine has been loaded, or there are new custom functions, named ranges or
  // limits: rebuild the engine and re-parse every formula against them, keeping
  // the formulas and registered sheets.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another sheet's engine may still have the settings from before
  useLayoutEffect(() => {
    const sheet = currentRef.current;
    if (!sheet) return;
    const { engine: current, settings: applied } = sheet;
    if (
      applied.module === module &&
      shallowEqual(applied.formulaFunctions, formulaFunctions) &&
      shallowEqual(applied.namedRanges, namedRanges) &&
      shallowEqual(applied.formulaLimits, formulaLimits)
    ) return;
    sheet.settings = { module, formulaFunctions, namedRanges, formulaLimits };
    const next = createEngine(sheet.settings, hasFailedRef.current);
    for (const [name, accessor] of Object.entries(registeredSheetsRef.current)) next.registerSheet(name, accessor);
    if (sheetsEngineRef.current === current) sheetsEngineRef.current = next;
    if (syncedEngineRef.current === current) syncedEngineRef.current = next;
    sheet.engine = next;
    engineRef.current = next;
    setRevision((count) => count + 1);
    const result = next.loadFormulas(current.getAllFormulas(), createAccessor());
    // A fresh engine cannot report children that belonged only to its
    // predecessor. Include them so serializers clear caches after a resize.
    const reported = new Set(result.updatedCells.map(cell => cell.cellKey));
    for (const formula of current.getAllFormulas()) {
      const spill = current.getSpillRange(formula.col, formula.row);
      if (!spill) continue;
      for (let row = spill.anchorRow; row <= spill.endRow; row++) for (let col = spill.anchorCol; col <= spill.endCol; col++) {
        const cellKey = `${col},${row}`;
        if (!reported.has(cellKey)) result.updatedCells.push({ cellKey, col, row, oldValue: current.getValue(col, row), newValue: next.getValue(col, row) });
      }
    }
    // Report only the cells whose value differs from the old engine's.
    report({
      ...result,
      updatedCells: result.updatedCells
        .map((c) => ({ ...c, oldValue: current.getValue(c.col, c.row) }))
        .filter((c) => !sameValue(c.oldValue, c.newValue)),
    });
  }, [engine, module, formulaFunctions, namedRanges, formulaLimits, createAccessor, report]);

  // --- Dependent recalculation ---
  // A consumer's onCellValueChanged usually applies the value with setState, so
  // recalculating inside the event handler reads the pre-edit data. Notifications
  // are queued and flushed after the next render instead. A new `items` array (an
  // edit, undo, or external update) is compared with the one before, so that only
  // the formulas that depend on what changed are calculated again.
  const pendingCellsRef = useRef<Array<{ col: number; row: number }>>([]);
  const [pendingTick, setPendingTick] = useState(0);
  const syncedItemsRef = useRef(items);
  const syncedColumnsRef = useRef(flatColumns);
  const syncedHiddenRef = useRef(isRowHidden);
  const syncedMergedRef = useRef(isCellMerged);
  // Engine whose formulas were last brought in line with the data (formulasFromData).
  const dataFormulasEngineRef = useRef<GridFormulaEngine | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: pendingTick is the deliberate trigger that flushes queued notifications; engine re-runs it when formulas are switched on so formulasFromData loads the data's formulas
  useLayoutEffect(() => {
    const prevItems = syncedItemsRef.current;
    const columnsChanged = syncedColumnsRef.current !== flatColumns;
    const hiddenChanged = syncedHiddenRef.current !== isRowHidden;
    const layoutChanged = columnsChanged || syncedMergedRef.current !== isCellMerged || (syncedEngineRef.current !== null && syncedEngineRef.current !== engineRef.current);
    const dataChanged = prevItems !== items || layoutChanged || hiddenChanged;
    syncedItemsRef.current = items;
    syncedColumnsRef.current = flatColumns;
    syncedHiddenRef.current = isRowHidden;
    syncedMergedRef.current = isCellMerged;
    syncedEngineRef.current = engineRef.current;
    const pending = pendingCellsRef.current;
    pendingCellsRef.current = [];
    const current = engineRef.current;
    if (!current) return;
    let adopted: IRecalcResult = { updatedCells: [] };
    if (formulasFromData) {
      const fresh = dataFormulasEngineRef.current !== current;
      dataFormulasEngineRef.current = current;
      if (fresh || dataChanged) {
        const sheet = currentRef.current;
        if (!sheet) return;
        sheet.dataFormulas ??= new Map();
        adopted = adoptDataFormulas(current, sheet.dataFormulas, fresh || columnsChanged ? null : prevItems, items, flatColumns, createAccessor());
        if (!dataChanged) report(adopted);
      }
    } else {
      dataFormulasEngineRef.current = null;
    }
    if (dataChanged) {
      const changed = layoutChanged ? undefined : changedCells(prevItems, items, flatColumns, current.formulaCount);
      const accessor = createAccessor();
      const updatedCells = [...adopted.updatedCells];
      const add = (result: IRecalcResult) => {
        for (const cell of result.updatedCells) if (!sameValue(cell.oldValue, cell.newValue)) updatedCells.push(cell);
        return result;
      };
      let result = add(changed ? current.onCellsChanged([...pending, ...changed], accessor) : current.recalcAll(accessor));
      if (changed && hiddenChanged) result = { ...result, ...add(current.onRowVisibilityChanged(accessor)) };
      // Adopted formulas already changed their values, so the recalc alone would not report them.
      report({ ...result, updatedCells });
    } else if (pending.length > 0) {
      report(current.onCellsChanged(pending, createAccessor()));
    }
  }, [items, flatColumns, pendingTick, createAccessor, report, formulasFromData, engine, isRowHidden, isCellMerged]);

  const getFormulaValue = useCallback((col: number, row: number): unknown => {
    return engineRef.current?.getValue(col, row);
  }, []);

  const getSpillRange = useCallback((col: number, row: number) => engineRef.current?.getSpillRange(col, row), []);

  const hasFormula = useCallback((col: number, row: number): boolean => {
    return engineRef.current?.hasFormula(col, row) ?? false;
  }, []);

  const getFormula = useCallback((col: number, row: number): string | undefined => {
    return engineRef.current?.getFormula(col, row);
  }, []);

  const setFormula = useCallback((col: number, row: number, formula: string | null): void => {
    if (!engineRef.current) return;
    report(engineRef.current.setFormula(col, row, formula, createAccessor()));
  }, [createAccessor, report]);

  const onCellsChanged = useCallback((cells: ReadonlyArray<{ col: number; row: number }>): void => {
    if (!engineRef.current || cells.length === 0) return;
    for (const cell of cells) pendingCellsRef.current.push({ col: cell.col, row: cell.row });
    setPendingTick((t) => t + 1);
  }, []);

  const onCellChanged = useCallback((col: number, row: number): void => {
    onCellsChanged([{ col, row }]);
  }, [onCellsChanged]);

  const getPrecedents = useCallback((col: number, row: number): IAuditEntry[] => {
    return engineRef.current?.getPrecedents(col, row) ?? [];
  }, []);

  const getDependents = useCallback((col: number, row: number): IAuditEntry[] => {
    return engineRef.current?.getDependents(col, row) ?? [];
  }, []);

  const getAuditTrail = useCallback((col: number, row: number): IAuditTrail | null => {
    return engineRef.current?.getAuditTrail(col, row) ?? null;
  }, []);

  const getAllFormulas = useCallback(
    (): Array<{ col: number; row: number; formula: string }> => engineRef.current?.getAllFormulas() ?? [],
    []
  );

  const loadFormulas = useCallback((list: Array<{ col: number; row: number; formula: string }>): void => {
    if (!engineRef.current) return;
    report(engineRef.current.loadFormulas(list, createAccessor()));
  }, [createAccessor, report]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the deliberate trigger: evaluators of the engine before are outdated
  const createDetachedEvaluator = useCallback(
    (options?: IDetachedEvaluationOptions) => engineRef.current?.createDetachedEvaluator(createAccessor(), options),
    [createAccessor, revision]
  );

  // Memoized so consumers' memos keyed on the result don't rebuild every render.
  const result = useMemo<UseFormulaEngineResult>(() => ({
    getFormulaValue,
    hasFormula,
    getSpillRange,
    getFormula,
    setFormula,
    onCellChanged,
    onCellsChanged,
    getPrecedents,
    getDependents,
    getAuditTrail,
    getAllFormulas,
    loadFormulas,
    createDetachedEvaluator,
    names: namedRangeNames(namedRanges),
    enabled: true,
    isLoading: module === null && !hasFailedRef.current,
    revision,
  }), [module, revision, namedRanges, getFormulaValue, hasFormula, getSpillRange, getFormula, setFormula, onCellChanged, onCellsChanged, getPrecedents, getDependents, getAuditTrail, getAllFormulas, loadFormulas, createDetachedEvaluator]);

  return formulas ? result : NOOP_RESULT;
}
