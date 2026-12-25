/**
 * The formula engine is a fifth of the code of a grid, and only grids with
 * `formulas` need it, so it is loaded for the first of them.
 */
import type { FormulaEngine } from '@alaarab/ogrid-core/formula';
import type { IAuditTrail, IRecalcResult } from '@alaarab/ogrid-core';
import { FormulaError } from '@alaarab/ogrid-core/formula';
import { createLazyModule } from './lazyModule';

export type FormulaEngineModule = typeof import('@alaarab/ogrid-core/formula/engine');

export const formulaEngineModule = /* @__PURE__ */ createLazyModule<FormulaEngineModule>(() => import('@alaarab/ogrid-core/formula/engine'));

/**
 * Load the formula engine before a grid needs it. Grids with `formulas` load
 * it when they are first shown and leave formula cells blank until it is
 * there; once this has resolved they have their results right away. Of use
 * before the first render, and in tests.
 */
export async function loadFormulaEngine(): Promise<void> {
  await formulaEngineModule.load();
}

/** What the grid uses of a formula engine. */
export type GridFormulaEngine = Pick<FormulaEngine,
  | 'formulaCount' | 'getValue' | 'getSpillRange' | 'hasFormula' | 'getFormula' | 'getAllFormulas' | 'setFormula' | 'loadFormulas'
  | 'onCellsChanged' | 'onRowVisibilityChanged' | 'onSheetChanged' | 'recalcAll' | 'registerSheet' | 'unregisterSheet'
  | 'getPrecedents' | 'getDependents'
> & {
  getAuditTrail: (col: number, row: number) => IAuditTrail | null;
  createDetachedEvaluator: (...args: Parameters<FormulaEngine['createDetachedEvaluator']>) => ReturnType<FormulaEngine['createDetachedEvaluator']> | undefined;
};

interface CellFormula { col: number; row: number; formula: string }

const NOTHING_CHANGED: IRecalcResult = { updatedCells: [] };
const nothingChanged = () => NOTHING_CHANGED;

/**
 * Keeps the formulas of a grid until there is an engine to calculate them.
 * Their cells are blank, or show an error once the engine could not be loaded.
 */
export class WaitingFormulas implements GridFormulaEngine {
  private readonly formulas = new Map<string, CellFormula>();
  private result: FormulaError | null = null;

  constructor(hasFailed: boolean) {
    if (hasFailed) this.fail();
  }
  fail(): void {
    this.result = new FormulaError('#ERROR!', 'The formula engine could not be loaded.');
  }
  get formulaCount(): number { return this.formulas.size; }
  hasFormula = (col: number, row: number): boolean => this.formulas.has(`${col},${row}`);
  getFormula = (col: number, row: number): string | undefined => this.formulas.get(`${col},${row}`)?.formula;
  getValue = (col: number, row: number): unknown => (this.hasFormula(col, row) ? this.result : undefined);
  getAllFormulas = (): CellFormula[] => [...this.formulas.values()];
  setFormula = (col: number, row: number, formula: string | null): IRecalcResult => {
    if (formula === null) this.formulas.delete(`${col},${row}`);
    else this.formulas.set(`${col},${row}`, { col, row, formula });
    return NOTHING_CHANGED;
  };
  loadFormulas = (formulas: readonly CellFormula[]): IRecalcResult => {
    this.formulas.clear();
    for (const { col, row, formula } of formulas) this.setFormula(col, row, formula);
    return NOTHING_CHANGED;
  };
  getSpillRange = () => undefined;
  createDetachedEvaluator = () => undefined;
  getPrecedents = () => [];
  getDependents = () => [];
  getAuditTrail = () => null;
  registerSheet = () => {};
  unregisterSheet = () => {};
  onCellsChanged = nothingChanged;
  onRowVisibilityChanged = nothingChanged;
  onSheetChanged = nothingChanged;
  recalcAll = nothingChanged;
}
