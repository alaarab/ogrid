import { FormulaError, type CellKey, type ISpillRange, type IGridDataAccessor } from './types';
import { fromCellKey, toCellKey } from './cellAddressUtils';

/** What each cell of a fixed block gets of a result. */
function fitToBlock(result: unknown, { rows, cols }: { rows: number; cols: number }): unknown {
  const array = Array.isArray(result) ? result as unknown[][] : [[result]];
  const at = (r: number, c: number) => {
    const row = array.length === 1 ? array[0] : array[r];
    return row && (row.length === 1 || c < row.length) ? row[row.length === 1 ? 0 : c] : new FormulaError('#N/A');
  };
  if (rows === 1 && cols === 1) return at(0, 0) ?? 0;
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => at(r, c)));
}

/** Rows are looked up in blocks of 16. */
const BLOCK_BITS = 4;
const MAX_BLOCKS = 64;
const blockOf = (sheet: string | undefined, block: number) => `${block}:${sheet ?? ''}`;
/** Undefined for a range over too many of them. */
function blocksOf({ sheet, anchorRow, endRow }: ISpillRange): string[] | undefined {
  const first = anchorRow >> BLOCK_BITS;
  const count = (endRow >> BLOCK_BITS) - first + 1;
  return count > MAX_BLOCKS ? undefined : Array.from({ length: count }, (_, i) => blockOf(sheet, first + i));
}

/** Array ownership is separate from source data and from formula storage. */
export class SpillStore {
  readonly ranges = new Map<CellKey, ISpillRange>();
  /** Ranges that formulas filled or tried to fill. */
  private readonly attempts = new Map<CellKey, ISpillRange>();
  /** Their anchors by sheet and by blocks of rows, so that a changed cell doesn't have to be compared with all of them. */
  private readonly byRows = new Map<string, Set<CellKey>>();
  /** Those that reach over too many blocks to be listed in each. */
  private readonly tall = new Set<CellKey>();
  readonly arrays = new Map<CellKey, unknown[][]>();
  readonly owners = new Map<CellKey, CellKey>();

  getRange(key: CellKey): ISpillRange | undefined {
    return this.ranges.get(this.owners.get(key) ?? key);
  }

  getValue(key: CellKey): unknown {
    const owner = this.owners.get(key);
    const range = owner && this.ranges.get(owner);
    const cell = fromCellKey(key);
    // A blank cell in an array shows as 0, as in Excel.
    return range && (this.arrays.get(owner)?.[cell.row - range.anchorRow]?.[cell.col - range.anchorCol] ?? 0);
  }

  children(key: CellKey): CellKey[] {
    const range = this.ranges.get(key);
    if (!range) return [];
    const children: CellKey[] = [];
    for (let row = range.anchorRow; row <= range.endRow; row++) for (let col = range.anchorCol; col <= range.endCol; col++) {
      const cell = toCellKey(col, row, range.sheet);
      if (cell !== key) children.push(cell);
    }
    return children;
  }

  remove(key: CellKey): void {
    for (const child of this.children(key)) this.owners.delete(child);
    this.ranges.delete(key);
    this.arrays.delete(key);
    const attempt = this.attempts.get(key);
    if (!attempt) return;
    this.attempts.delete(key);
    this.tall.delete(key);
    for (const name of blocksOf(attempt) ?? []) {
      const anchors = this.byRows.get(name);
      if (anchors?.delete(key) && !anchors.size) this.byRows.delete(name);
    }
  }

  private noteAttempt(key: CellKey, range: ISpillRange): void {
    this.attempts.set(key, range);
    const blocks = blocksOf(range);
    if (!blocks) { this.tall.add(key); return; }
    for (const name of blocks) {
      const anchors = this.byRows.get(name);
      if (anchors) anchors.add(key);
      else this.byRows.set(name, new Set([key]));
    }
  }

  /** Anchors whose output (including a blocked output) intersects these changes. */
  affected(keys: Iterable<CellKey>, outputsChanged = false): Set<CellKey> {
    const result = new Set<CellKey>();
    if (!this.attempts.size) return result;
    for (const key of keys) {
      const { col, row, sheet } = fromCellKey(key);
      for (const anchors of [this.byRows.get(blockOf(sheet, row >> BLOCK_BITS)), this.tall]) for (const anchor of anchors ?? []) {
        const range = this.attempts.get(anchor);
        if (!range || (outputsChanged && this.owners.get(key) === anchor)) continue;
        if (key !== anchor && range.sheet === sheet && col >= range.anchorCol && col <= range.endCol && row >= range.anchorRow && row <= range.endRow) result.add(anchor);
      }
    }
    return result;
  }

  put(key: CellKey, result: unknown, accessor: IGridDataAccessor, hasFormula: (key: CellKey) => boolean): unknown {
    const { col, row, sheet } = fromCellKey(key);
    const block = accessor.getFixedArray?.(col, row);
    const fitted = block ? fitToBlock(result, block) : result;
    if (!Array.isArray(fitted)) return fitted;
    const array = fitted as unknown[][];
    const width = array[0]?.length ?? 0;
    if (!array.length || !width) return new FormulaError('#CALC!', 'Empty array');
    if (array.some(r => !Array.isArray(r) || r.length !== width)) return new FormulaError('#VALUE!', 'Array must be rectangular');
    const range: ISpillRange = { anchorCol: col, anchorRow: row, endCol: col + width - 1, endRow: row + array.length - 1, ...(sheet ? { sheet } : {}) };
    this.noteAttempt(key, range);
    if (range.endCol >= 16384 || range.endRow >= 1048576) return new FormulaError('#SPILL!', 'Spill exceeds worksheet bounds');
    for (let r = row; r <= range.endRow; r++) for (let c = col; c <= range.endCol; c++) {
      const child = toCellKey(c, r, sheet);
      if (accessor.isCellMerged?.(c, r)) return new FormulaError('#SPILL!', 'Spill intersects merged cells');
      if (child === key) continue;
      const raw = c < accessor.getColumnCount() && r < accessor.getRowCount() ? accessor.getCellValue(c, r) : undefined;
      if (hasFormula(child) || accessor.isCellOccupied?.(c, r) || this.owners.has(child) || (raw !== undefined && raw !== null && raw !== '')) return new FormulaError('#SPILL!', 'Spill range is blocked');
    }
    this.ranges.set(key, range);
    this.arrays.set(key, array);
    for (let r = row; r <= range.endRow; r++) for (let c = col; c <= range.endCol; c++) {
      const child = toCellKey(c, r, sheet);
      if (child !== key) this.owners.set(child, key);
    }
    return array[0]?.[0] ?? 0;
  }

  clear(): void {
    this.ranges.clear(); this.attempts.clear(); this.byRows.clear(); this.tall.clear(); this.arrays.clear(); this.owners.clear();
  }
}
