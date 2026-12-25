import { describe, expect, it } from 'bun:test';
import { formatSelectionAsTsv, parseTsvClipboard } from '../clipboardHelpers';
import { processClientSideData } from '../clientSideData';
import { WindowedRowCache } from '../windowedRowCache';
import type { IColumnDef } from '../../types';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('copying formulas', () => {
  it('quotes a formula that spans lines, so the block pastes back with the same shape', () => {
    const formula = '=IF(A1>0,\n"yes",\n"no")';
    const columns: IColumnDef<{ a: number; b: string }>[] = [{ columnId: 'a', name: 'A' }, { columnId: 'b', name: 'B' }];
    const tsv = formatSelectionAsTsv([{ a: 1, b: '' }], columns, { startRow: 0, startCol: 0, endRow: 0, endCol: 1 }, {
      colOffset: 0, flatColumns: columns, hasFormula: (col) => col === 1, getFormula: (col) => (col === 1 ? formula : undefined),
    });
    expect(parseTsvClipboard(tsv)).toEqual([['1', formula]]);
  });
});

describe('sorting', () => {
  it('puts NaN with the blanks and still sorts the rest', () => {
    const rows = [5, Number.NaN, 3, 9, Number.NaN, 1].map((n) => ({ n }));
    const columns: IColumnDef<{ n: number }>[] = [{ columnId: 'n', name: 'N' }];
    expect(processClientSideData(rows, columns, {}, 'n', 'asc').map((r) => r.n)).toEqual([Number.NaN, Number.NaN, 1, 3, 5, 9]);
  });
});

describe('WindowedRowCache', () => {
  it('does not ask again for a block that came back short', async () => {
    let calls = 0;
    const cache = new WindowedRowCache<number>({
      dataSource: { getRowCount: async () => 10, getRows: async () => { calls++; return { items: [0, 1, 2] }; } },
      blockSize: 10,
    });
    cache.setContext({ filters: {} });
    await flush();
    cache.ensureRange(0, 10);
    await flush();
    cache.ensureRange(0, 10);
    await flush();
    expect(calls).toBe(1);
    cache.invalidate();
    await flush();
    cache.ensureRange(0, 10);
    expect(calls).toBe(2);
  });

  it('reports failed rows and counts to onError', async () => {
    const errors: string[] = [];
    const cache = new WindowedRowCache<number>({
      dataSource: { getRowCount: async () => { throw new Error('count'); }, getRows: async () => { throw new Error('rows'); } },
      onError: (error) => errors.push((error as Error).message),
    });
    cache.setContext({ filters: {} });
    cache.ensureRange(0, 5);
    await flush();
    expect(errors.sort()).toEqual(['count', 'rows']);
  });
});
