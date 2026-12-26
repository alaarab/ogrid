import { indexToColumnLetter } from '../utils/cellReference';
import { parseCellRef, quoteSheetName } from './cellAddressUtils';
import { tokenize } from './tokenizer';
import { FormulaError, type ICellAddress, type Token } from './types';
import { parseWholeRef, SHEET_COLS, SHEET_ROWS, wholeRange } from './wholeReferences';

/** A reference as a formula has it. The ends are as written, so not necessarily in order. */
export interface IFormulaReference {
  /** `col` and `row` are whole columns and rows, whose ends are at the edges of the sheet. */
  kind: 'cell' | 'range' | 'col' | 'row';
  sheet?: string;
  start: ICellAddress;
  /** The same as `start` for a cell. */
  end: ICellAddress;
}

export interface IReferenceOptions {
  /** Defined names, in capitals. One such as `TAX2024` reads as a cell. */
  names?: { has(name: string): boolean };
  /** Throw when the formula cannot be read, rather than leave it as it is. */
  strict?: boolean;
}

export interface ILocatedReference extends IFormulaReference {
  /** Where it is in the formula, with the name of the sheet and the `#` of a spilled range. */
  from: number;
  to: number;
  /** Where it starts after the name of the sheet. */
  cells: number;
  /** Repeated sheet qualifier after the colon, as written. */
  endSheet?: string;
  isSpill: boolean;
}

/** Every reference in a formula. Throws when the formula cannot be read. */
export function findReferences(formula: string, names?: IReferenceOptions['names']): ILocatedReference[] {
  const offset = formula.startsWith('=') ? 1 : 0;
  const tokens = tokenize(formula.slice(offset));
  const found: ILocatedReference[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token?.type !== 'CELL_REF' && token?.type !== 'WHOLE_REF') continue;
    const before = tokens[i - 1];
    const sheet = before?.type === 'SHEET_REF' ? before : undefined;
    if (!sheet && names?.has(token.value.toUpperCase())) continue;
    const whole = token.type === 'WHOLE_REF' ? parseWholeRef(token.value) : null;
    const start = whole ? wholeRange(whole).start : parseCellRef(token.value);
    let last: Token = token;
    let end = whole ? wholeRange(whole).end : start;
    const qualifier = tokens[i + 2];
    const repeated = qualifier?.type === 'SHEET_REF' && sheet?.value.toLowerCase() === qualifier.value.toLowerCase();
    const next = repeated ? tokens[i + 3] : qualifier;
    if (!whole && tokens[i + 1]?.type === 'COLON' && next?.type === 'CELL_REF') {
      end = parseCellRef(next.value);
      last = next;
      i += repeated ? 3 : 2;
    }
    const hash = tokens[i + 1]?.type === 'HASH' ? tokens[i + 1] : undefined;
    if (!start || !end) continue;
    found.push({
      kind: whole ? whole.axis : last === token ? 'cell' : 'range',
      ...(sheet ? { sheet: sheet.value } : {}),
      start, end,
      from: (sheet ?? token).position + offset,
      cells: token.position + offset,
      ...(repeated && last !== token ? { endSheet: formula.slice(qualifier.position + offset, last.position + offset) } : {}),
      to: hash ? hash.position + offset + 1 : last.position + offset + last.value.length,
      isSpill: hash !== undefined,
    });
  }
  return found;
}

function isOnSheet({ col, row }: ICellAddress): boolean {
  return col >= 0 && col < SHEET_COLS && row >= 0 && row < SHEET_ROWS;
}

function formatCells({ kind, start, end }: IFormulaReference, endSheet = ''): string {
  const column = ({ absCol, col }: ICellAddress) => `${absCol ? '$' : ''}${indexToColumnLetter(col)}`;
  const row = ({ absRow, row: index }: ICellAddress) => `${absRow ? '$' : ''}${index + 1}`;
  const part = (end: ICellAddress) => kind === 'col' ? column(end) : kind === 'row' ? row(end) : column(end) + row(end);
  return kind === 'cell' ? part(start) : `${part(start)}:${endSheet}${part(end)}`;
}

/**
 * Rewrites the references of a formula. `change` gets each of them and returns
 * what comes in its place, or null for cells that are gone, which is `#REF!`.
 * So is one that ends up off the sheet. Text, functions such as LOG10 and
 * defined names stay as they are.
 */
export function replaceReferences(formula: string, change: (reference: IFormulaReference) => IFormulaReference | null, { names, strict }: IReferenceOptions = {}): string {
  let references: ILocatedReference[];
  try { references = findReferences(formula, names); } catch (error) {
    // Rather a formula that is still wrong than one that is wrong in another way.
    if (strict || !(error instanceof FormulaError)) throw error;
    return formula;
  }
  let result = '';
  let at = 0;
  for (const reference of references) {
    const changed = change(reference);
    if (changed === reference) continue;
    result += formula.slice(at, reference.from);
    at = reference.to;
    if (!changed || !isOnSheet(changed.start) || !isOnSheet(changed.end)) { result += '#REF!'; continue; }
    const sheet = changed.sheet === reference.sheet ? formula.slice(reference.from, reference.cells) : changed.sheet === undefined ? '' : `${quoteSheetName(changed.sheet)}!`;
    result += sheet + formatCells(changed, changed.sheet === reference.sheet ? reference.endSheet : '') + (reference.isSpill ? '#' : '');
  }
  return result + formula.slice(at);
}

/**
 * Moves the relative references of a formula, as when it is copied to another
 * cell. `$A$1` stays, `$A1` and `A$1` move one way only. A reference that ends
 * up off the sheet becomes `#REF!`.
 *
 * @param formula   The formula string (e.g. "=A1+B1")
 * @param colDelta  Column offset to apply to relative column references
 * @param rowDelta  Row offset to apply to relative row references
 */
export function adjustFormulaReferences(formula: string, colDelta: number, rowDelta: number, options?: IReferenceOptions): string {
  if (colDelta === 0 && rowDelta === 0) return formula;
  const move = (at: ICellAddress): ICellAddress => ({ ...at, col: at.absCol ? at.col : at.col + colDelta, row: at.absRow ? at.row : at.row + rowDelta });
  return replaceReferences(formula, (reference) => ({ ...reference, start: move(reference.start), end: move(reference.end) }), options);
}

/** Row or column axis of a structural change (insert/delete rows or columns). */
export type StructureAxis = 'row' | 'col';

/**
 * New position of a coordinate after `count` rows/columns are inserted
 * (count > 0) or deleted (count < 0) at `at`. Null for a deleted coordinate.
 */
function shiftCoord(coord: number, at: number, count: number): number | null {
  if (count > 0) return coord >= at ? coord + count : coord;
  const lastDeleted = at - count - 1;
  if (coord < at) return coord;
  if (coord <= lastDeleted) return null;
  return coord + count;
}

/** New [low, high] span of a range after the change, or null when all of it is deleted. */
function shiftSpan(low: number, high: number, at: number, count: number): [number, number] | null {
  if (count > 0) return [low >= at ? low + count : low, high >= at ? high + count : high];
  const lastDeleted = at - count - 1;
  const newLow = low < at ? low : low > lastDeleted ? low + count : at;
  const newHigh = high < at ? high : high > lastDeleted ? high + count : at - 1;
  return newHigh < newLow ? null : [newLow, newHigh];
}

/**
 * Rewrites the cell references in a formula for rows or columns inserted or
 * deleted at `at` (0-based), the way a spreadsheet does: references at or past
 * the change move with their cells, relative and absolute alike. A reference
 * to a deleted cell becomes `#REF!`; a range loses its deleted part and becomes
 * `#REF!` only when all of it is deleted. What an insertion moves off the sheet
 * is cut from a range too.
 *
 * References qualified with a sheet name (`Sheet2!A1`) point at other sheets
 * and are left alone, as are named ranges.
 *
 * @param formula The formula string (with or without the leading '=').
 * @param axis    'row' for row inserts/deletes, 'col' for columns.
 * @param at      First inserted/deleted row or column (0-based).
 * @param count   Positive to insert that many, negative to delete that many.
 */
export function shiftFormulaReferences(formula: string, axis: StructureAxis, at: number, count: number, options?: IReferenceOptions): string {
  if (count === 0) return formula;
  const last = (axis === 'row' ? SHEET_ROWS : SHEET_COLS) - 1;
  return replaceReferences(formula, (reference) => {
    const { sheet, kind, start, end } = reference;
    const low = Math.min(start[axis], end[axis]), high = Math.max(start[axis], end[axis]);
    // All rows are still all rows afterwards.
    if (sheet !== undefined || (low === 0 && high === last)) return reference;
    if (kind === 'cell') {
      const moved = shiftCoord(low, at, count);
      return moved === low ? reference : moved === null ? null : { ...reference, start: { ...start, [axis]: moved } };
    }
    const span = shiftSpan(low, high, at, count);
    if (!span) return null;
    const [first, final] = [span[0], Math.min(span[1], last)];
    if (first === low && final === high) return reference;
    const inOrder = start[axis] <= end[axis];
    return { ...reference, start: { ...start, [axis]: inOrder ? first : final }, end: { ...end, [axis]: inOrder ? final : first } };
  }, options);
}

/**
 * Moves formula cells for rows or columns inserted or deleted at `at`: cells
 * past the change move with it, cells in deleted rows/columns are dropped, and
 * every formula's references are rewritten with `shiftFormulaReferences`.
 */
export function shiftFormulaCells(
  formulas: ReadonlyArray<{ col: number; row: number; formula: string }>,
  axis: StructureAxis,
  at: number,
  count: number,
  options?: IReferenceOptions,
): Array<{ col: number; row: number; formula: string }> {
  const result: Array<{ col: number; row: number; formula: string }> = [];
  for (const f of formulas) {
    const moved = shiftCoord(axis === 'row' ? f.row : f.col, at, count);
    if (moved === null) continue;
    result.push({
      col: axis === 'col' ? moved : f.col,
      row: axis === 'row' ? moved : f.row,
      formula: shiftFormulaReferences(f.formula, axis, at, count, options),
    });
  }
  return result;
}

type Place = { col: number; row: number };
type CellMove = (cell: Place, sheet: string | undefined) => Place | undefined;

/** The new ends of a rectangle if every cell moved by the same offset. */
export function movedRange(start: Place, end: Place, move: CellMove, moveCount?: number, sheet?: string) {
  const first = move(start, sheet);
  if (!first) return undefined;
  if (start === end) return { start: first, end: first };
  const left = Math.min(start.col, end.col), right = Math.max(start.col, end.col);
  const top = Math.min(start.row, end.row), bottom = Math.max(start.row, end.row);
  if (moveCount !== undefined && (right - left + 1) * (bottom - top + 1) > moveCount) return undefined;
  const dx = first.col - start.col, dy = first.row - start.row;
  for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) {
    if (col === start.col && row === start.row) continue;
    const target = move({ col, row }, sheet);
    if (!target || target.col !== col + dx || target.row !== row + dy) return undefined;
  }
  return { start: first, end: { col: end.col + dx, row: end.row + dy } };
}

/**
 * Rewrites the references to cells that were cut and pasted elsewhere, which
 * formulas follow: `$A$1` and `A1` alike. `move` gives the new place of a cell,
 * or undefined when it stayed; `sheet` is the one the reference names, if any.
 * A range follows when all of it moved. With the number of moves known,
 * larger ranges can be ruled out without visiting their cells.
 */
export function moveFormulaReferences(
  formula: string,
  move: CellMove,
  options?: IReferenceOptions & { moveCount?: number },
): string {
  return replaceReferences(formula, (reference) => {
    const { kind, sheet, start, end } = reference;
    if (kind !== 'cell' && kind !== 'range') return reference;
    const moved = movedRange(start, end, move, options?.moveCount, sheet);
    return moved ? { ...reference, start: { ...start, ...moved.start }, end: { ...end, ...moved.end } } : reference;
  }, options);
}
