/**
 * The formula engine alone. Also exported from `@alaarab/ogrid-core/formula`.
 * This separate entry (`@alaarab/ogrid-core/formula/engine`) lets UI packages
 * load it for the first grid with formulas, and keeps it out of all others.
 */
export { FormulaEngine } from './formulaEngine';
export type { IFormulaEngineConfig } from './types';
