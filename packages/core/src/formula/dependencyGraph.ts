import type { CellKey, IRecalcPlan } from './types';
import { fromCellKey } from './cellAddressUtils';

const EMPTY_SET: ReadonlySet<CellKey> = Object.freeze(new Set<CellKey>());

/**
 * A rectangular range a formula depends on, kept as a range rather than
 * expanded into one dependency per cell: `=SUM(A1:A100000)` is one entry.
 */
export interface IRangeDependency {
  /** Changes require recalculation, but only evaluation can tell which cell is read. */
  invalidateOnly?: boolean;
  sheet?: string;
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

interface RangeEntry {
  owner: CellKey;
  range: IRangeDependency;
}

/** During planning, possible reads enqueue a formula without ordering it after the whole range. */
function addOwner({ owner, range }: RangeEntry, owners: CellKey[], invalidate?: (owner: CellKey) => void): void {
  if (range.invalidateOnly && invalidate) invalidate(owner);
  else owners.push(owner);
}

/** Ranges spanning more columns than this skip the per-column index. */
const MAX_INDEXED_COL_SPAN = 64;

function rangeContains(range: IRangeDependency, col: number, row: number, sheet: string | undefined): boolean {
  return (
    (range.sheet ?? undefined) === sheet &&
    col >= range.minCol && col <= range.maxCol &&
    row >= range.minRow && row <= range.maxRow
  );
}

export class DependencyGraph {
  /** cell -> set of cells it depends on (single-cell references in its formula) */
  private dependencies: Map<CellKey, Set<CellKey>> = new Map();

  /** cell -> set of cells that depend on it (reverse index of `dependencies`) */
  private dependents: Map<CellKey, Set<CellKey>> = new Map();

  /** cell -> ranges it depends on */
  private rangeDependencies: Map<CellKey, RangeEntry[]> = new Map();

  /** sheet ('' = main) -> column -> range entries covering that column */
  private rangesByColumn: Map<string, Map<number, Set<RangeEntry>>> = new Map();

  /** sheet ('' = main) -> range entries too wide to index per column */
  private wideRanges: Map<string, Set<RangeEntry>> = new Map();

  /**
   * Set the dependencies for a cell, replacing any previous ones.
   * `deps` are single-cell references; `ranges` are range references.
   */
  setDependencies(cell: CellKey, deps: Set<CellKey>, ranges: readonly IRangeDependency[] = []): void {
    // Remove old dependencies first (clean up reverse index)
    this.removeDependenciesInternal(cell);

    // Set new forward dependencies (take ownership  -  caller should not reuse `deps`)
    this.dependencies.set(cell, deps);

    // Update reverse index: for each dep, record that `cell` depends on it
    for (const dep of deps) {
      let depSet = this.dependents.get(dep);
      if (!depSet) {
        depSet = new Set();
        this.dependents.set(dep, depSet);
      }
      depSet.add(cell);
    }

    if (ranges.length > 0) {
      const entries = ranges.map((range) => ({ owner: cell, range }));
      this.rangeDependencies.set(cell, entries);
      for (const entry of entries) this.indexRange(entry);
    }
  }

  /**
   * Remove all dependency information for a cell. Cells that reference
   * `cell` keep their edges: their formulas still point at it.
   */
  removeDependencies(cell: CellKey): void {
    this.removeDependenciesInternal(cell);
  }

  /**
   * Get all cells that directly or transitively depend on `changedCell`,
   * returned in topological order (a cell appears AFTER all cells it depends on).
   *
   * Uses Kahn's algorithm. If a cycle is detected, cycle participants are
   * appended at the end (the engine will assign #CIRC! to them).
   */
  getRecalcOrder(changedCell: CellKey): CellKey[] {
    return this.topologicalSort(new Set([changedCell])).order;
  }

  /**
   * Like `getRecalcOrder`, but also reports which cells are genuine cycle
   * participants so the caller can mark exactly those #CIRC!.
   */
  getRecalcPlan(changedCell: CellKey): IRecalcPlan {
    return this.topologicalSort(new Set([changedCell]));
  }

  /**
   * Same as getRecalcOrder but for multiple changed cells.
   * Union of all transitive dependents, topologically sorted.
   */
  getRecalcOrderBatch(changedCells: CellKey[]): CellKey[] {
    return this.topologicalSort(new Set(changedCells)).order;
  }

  /**
   * Like `getRecalcOrderBatch`, but also reports cycle participants.
   * `alsoRecalc` cells (e.g. volatile formulas) are included in the plan even
   * when nothing they reference changed, together with their dependents.
   */
  getRecalcPlanBatch(changedCells: CellKey[], alsoRecalc?: Iterable<CellKey>): IRecalcPlan {
    return this.topologicalSort(new Set(changedCells), alsoRecalc);
  }

  /**
   * Check if giving `cell` these dependencies would create a cycle, i.e. if
   * any proposed dependency is `cell` itself or already depends on `cell`.
   */
  wouldCreateCycle(cell: CellKey, deps: Set<CellKey>, ranges: readonly IRangeDependency[] = []): boolean {
    const hits = (key: CellKey): boolean => {
      if (deps.has(key)) return true;
      if (ranges.length === 0) return false;
      const { col, row, sheet } = fromCellKey(key);
      for (const range of ranges) {
        if (!range.invalidateOnly && rangeContains(range, col, row, sheet)) return true;
      }
      return false;
    };

    if (hits(cell)) return true;

    // Walk everything that transitively depends on `cell`.
    const visited = new Set<CellKey>([cell]);
    const stack: CellKey[] = [cell];
    while (stack.length > 0) {
      const current = stack.pop() as CellKey;
      for (const dependent of this.collectDependents(current, () => undefined)) {
        if (visited.has(dependent)) continue;
        if (hits(dependent)) return true;
        visited.add(dependent);
        stack.push(dependent);
      }
    }
    return false;
  }

  /**
   * Return direct dependents of a cell: cells whose formulas reference it,
   * either directly or through a range. Returns an empty set if none.
   */
  getDependents(cell: CellKey): ReadonlySet<CellKey> {
    const direct = this.dependents.get(cell);
    const viaRanges = this.rangeDependentsOf(cell);
    if (viaRanges.length === 0) return direct ?? EMPTY_SET;
    const all = new Set<CellKey>(direct);
    for (const owner of viaRanges) all.add(owner);
    return all;
  }

  /**
   * Return direct single-cell dependencies of a cell (cells referenced in
   * this cell's formula). Range references are in `getRangeDependencies`.
   */
  getDependencies(cell: CellKey): ReadonlySet<CellKey> {
    return this.dependencies.get(cell) ?? EMPTY_SET;
  }

  /** Return the range references of a cell's formula. */
  getRangeDependencies(cell: CellKey): readonly IRangeDependency[] {
    const entries = this.rangeDependencies.get(cell);
    return entries ? entries.map((e) => e.range) : [];
  }

  /**
   * Clear all maps entirely.
   */
  clear(): void {
    this.dependencies.clear();
    this.dependents.clear();
    this.rangeDependencies.clear();
    this.rangesByColumn.clear();
    this.wideRanges.clear();
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private indexRange(entry: RangeEntry): void {
    const sheetKey = entry.range.sheet ?? '';
    const { minCol, maxCol } = entry.range;
    if (maxCol - minCol + 1 > MAX_INDEXED_COL_SPAN) {
      let wide = this.wideRanges.get(sheetKey);
      if (!wide) {
        wide = new Set();
        this.wideRanges.set(sheetKey, wide);
      }
      wide.add(entry);
      return;
    }
    let byCol = this.rangesByColumn.get(sheetKey);
    if (!byCol) {
      byCol = new Map();
      this.rangesByColumn.set(sheetKey, byCol);
    }
    for (let c = minCol; c <= maxCol; c++) {
      let set = byCol.get(c);
      if (!set) {
        set = new Set();
        byCol.set(c, set);
      }
      set.add(entry);
    }
  }

  private unindexRange(entry: RangeEntry): void {
    const sheetKey = entry.range.sheet ?? '';
    const { minCol, maxCol } = entry.range;
    if (maxCol - minCol + 1 > MAX_INDEXED_COL_SPAN) {
      const wide = this.wideRanges.get(sheetKey);
      wide?.delete(entry);
      if (wide && wide.size === 0) this.wideRanges.delete(sheetKey);
      return;
    }
    const byCol = this.rangesByColumn.get(sheetKey);
    if (!byCol) return;
    for (let c = minCol; c <= maxCol; c++) {
      const set = byCol.get(c);
      if (!set) continue;
      set.delete(entry);
      if (set.size === 0) byCol.delete(c);
    }
    if (byCol.size === 0) this.rangesByColumn.delete(sheetKey);
  }

  /** Owners of ranges that contain `cell`. */
  private rangeDependentsOf(cell: CellKey, invalidate?: (owner: CellKey) => void): CellKey[] {
    if (this.rangeDependencies.size === 0) return [];
    const { col, row, sheet } = fromCellKey(cell);
    const sheetKey = sheet ?? '';
    const owners: CellKey[] = [];
    const candidates = this.rangesByColumn.get(sheetKey)?.get(col);
    if (candidates) {
      for (const entry of candidates) {
        if (row >= entry.range.minRow && row <= entry.range.maxRow) addOwner(entry, owners, invalidate);
      }
    }
    const wide = this.wideRanges.get(sheetKey);
    if (wide) {
      for (const entry of wide) {
        if (rangeContains(entry.range, col, row, sheet)) addOwner(entry, owners, invalidate);
      }
    }
    return owners;
  }

  /** Direct dependents (cell refs + ranges), deduplicated, as an array. */
  private collectDependents(cell: CellKey, invalidate: (owner: CellKey) => void): CellKey[] {
    const direct = this.dependents.get(cell);
    const viaRanges = this.rangeDependentsOf(cell, invalidate);
    if (viaRanges.length === 0) return direct ? Array.from(direct) : [];
    const all = new Set<CellKey>(direct);
    for (const owner of viaRanges) all.add(owner);
    return Array.from(all);
  }

  /**
   * Remove `cell`'s forward dependencies (cells and ranges) and clean up the
   * reverse indexes.
   */
  private removeDependenciesInternal(cell: CellKey): void {
    const oldDeps = this.dependencies.get(cell);
    if (oldDeps) {
      // For each old dependency, remove `cell` from its dependents set
      for (const oldDep of oldDeps) {
        const depSet = this.dependents.get(oldDep);
        if (depSet) {
          depSet.delete(cell);
          if (depSet.size === 0) {
            this.dependents.delete(oldDep);
          }
        }
      }
      this.dependencies.delete(cell);
    }

    const oldRanges = this.rangeDependencies.get(cell);
    if (oldRanges) {
      for (const entry of oldRanges) this.unindexRange(entry);
      this.rangeDependencies.delete(cell);
    }
  }

  /**
   * Topological sort using Kahn's algorithm.
   *
   * 1. Collect all cells transitively dependent on the changed cell(s)
   *    (plus any `alsoRecalc` cells and their dependents).
   * 2. Count, for each affected cell, how many affected cells it depends on.
   * 3. Start with cells whose count is 0 (only depend on unaffected
   *    cells or the changed cells themselves).
   * 4. Process queue: for each cell, reduce the count of its dependents,
   *    add to queue when it reaches 0.
   * 5. If any cells remain unprocessed, they're in a cycle  -  append them
   *    at the end (engine marks as #CIRC!).
   */
  private topologicalSort(changedCells: Set<CellKey>, alsoRecalc?: Iterable<CellKey>): IRecalcPlan {
    // Direct dependents are computed once per visited cell and reused below.
    const dependentsOf = new Map<CellKey, CellKey[]>();
    const getDeps = (cell: CellKey): CellKey[] => {
      let list = dependentsOf.get(cell);
      if (!list) {
        list = this.collectDependents(cell, enqueue);
        dependentsOf.set(cell, list);
      }
      return list;
    };

    // Step 1: Collect all transitively affected cells via BFS on dependents
    const affected = new Set<CellKey>();
    const bfsQueue: CellKey[] = [];
    const enqueue = (cell: CellKey) => {
      if (affected.has(cell)) return;
      affected.add(cell);
      bfsQueue.push(cell);
    };
    if (alsoRecalc) for (const cell of alsoRecalc) enqueue(cell);
    for (const changed of changedCells) for (const dep of getDeps(changed)) enqueue(dep);

    let head = 0;
    while (head < bfsQueue.length) {
      const current = bfsQueue[head++];
      if (current === undefined) continue;
      for (const dep of getDeps(current)) enqueue(dep);
    }

    if (affected.size === 0) {
      return { order: [], cyclic: new Set<CellKey>() };
    }

    // Step 2: in-degree = number of affected cells each affected cell depends on
    const inDegree = new Map<CellKey, number>();
    for (const cell of affected) inDegree.set(cell, 0);
    for (const cell of affected) {
      for (const dependent of getDeps(cell)) {
        if (affected.has(dependent)) {
          inDegree.set(dependent, (inDegree.get(dependent) ?? 0) + 1);
        }
      }
    }

    // Step 3: Start with cells whose in-degree is 0
    const queue: CellKey[] = [];
    for (const [cell, degree] of inDegree) {
      if (degree === 0) {
        queue.push(cell);
      }
    }

    // Step 4: Process queue (Kahn's algorithm)
    const result: CellKey[] = [];
    let queueHead = 0;

    while (queueHead < queue.length) {
      const cell = queue[queueHead++];
      if (cell === undefined) continue;
      result.push(cell);

      for (const dependent of getDeps(cell)) {
        if (affected.has(dependent)) {
          const newDegree = (inDegree.get(dependent) ?? 0) - 1;
          inDegree.set(dependent, newDegree);
          if (newDegree === 0) {
            queue.push(dependent);
          }
        }
      }
    }

    const cyclic = new Set<CellKey>();
    if (result.length < affected.size) {
      const processed = new Set(result);
      const remaining = new Set([...affected].filter(cell => !processed.has(cell)));
      const visited = new Set<CellKey>();
      const finish: CellKey[] = [];
      const reverse = new Map<CellKey, CellKey[]>();
      for (const cell of remaining) {
        for (const dependent of getDeps(cell)) {
          if (!remaining.has(dependent)) continue;
          const list = reverse.get(dependent) ?? [];
          list.push(cell);
          reverse.set(dependent, list);
        }
      }
      for (const cell of remaining) {
        if (visited.has(cell)) continue;
        const stack: Array<{ cell: CellKey; exit: boolean }> = [{ cell, exit: false }];
        while (stack.length) {
          const entry = stack.pop();
          if (!entry) break;
          if (entry.exit) { finish.push(entry.cell); continue; }
          if (visited.has(entry.cell)) continue;
          visited.add(entry.cell);
          stack.push({ cell: entry.cell, exit: true });
          for (const dependent of getDeps(entry.cell)) if (remaining.has(dependent) && !visited.has(dependent)) stack.push({ cell: dependent, exit: false });
        }
      }
      visited.clear();
      for (const cell of finish.reverse()) {
        if (visited.has(cell)) continue;
        const component: CellKey[] = [];
        const stack = [cell];
        visited.add(cell);
        while (stack.length) {
          const current = stack.pop();
          if (!current) break;
          component.push(current);
          for (const precedent of reverse.get(current) ?? []) if (!visited.has(precedent)) { visited.add(precedent); stack.push(precedent); }
        }
        if (component.length > 1 || getDeps(cell).includes(cell)) for (const member of component) cyclic.add(member);
      }
      for (const cell of cyclic) result.push(cell);
      for (const cell of cyclic) for (const dependent of getDeps(cell)) {
        if (!remaining.has(dependent) || cyclic.has(dependent)) continue;
        const degree = (inDegree.get(dependent) ?? 0) - 1;
        inDegree.set(dependent, degree);
        if (degree === 0) queue.push(dependent);
      }
      while (queueHead < queue.length) {
        const cell = queue[queueHead++];
        if (!cell) continue;
        result.push(cell);
        for (const dependent of getDeps(cell)) {
          if (!remaining.has(dependent) || cyclic.has(dependent)) continue;
          const degree = (inDegree.get(dependent) ?? 0) - 1;
          inDegree.set(dependent, degree);
          if (degree === 0) queue.push(dependent);
        }
      }
    }

    return { order: result, cyclic };
  }
}
