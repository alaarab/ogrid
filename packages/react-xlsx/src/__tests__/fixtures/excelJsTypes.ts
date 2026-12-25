/** What ExcelJS takes and its types leave out. */
import type ExcelJS from 'exceljs';

/** A formula of several cells. */
export const sharedFormula = (value: ExcelJS.CellFormulaValue & { shareType: 'shared' | 'array'; ref: string }): ExcelJS.CellFormulaValue => value;

/** Where an image goes, in columns and rows. */
export const imageRange = (range: Record<'tl' | 'br', { col: number; row: number }> & { editAs?: string }) => range as unknown as ExcelJS.ImageRange;

/** A validation rule of a kind that is not in the types: `any` or `time`. */
export const validation = (rule: Omit<ExcelJS.DataValidation, 'type'> & { type: string }) => rule as ExcelJS.DataValidation;
