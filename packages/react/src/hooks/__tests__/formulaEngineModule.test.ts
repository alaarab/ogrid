import { act, renderHook } from '@testing-library/react';
import type { IColumnDef, IRecalcResult } from '@alaarab/ogrid-core';
import { formulaEngineModule, loadFormulaEngine, type FormulaEngineModule } from '../formulaEngineModule';
import { createLazyModule } from '../lazyModule';
import { useFormulaEngine, type UseFormulaEngineParams } from '../useFormulaEngine';

interface Row { a: number; b: number }
const flatColumns: IColumnDef<Row>[] = [{ columnId: 'a', name: 'A' }, { columnId: 'b', name: 'B' }, { columnId: 'c', name: 'C' }];
const items: Row[] = [{ a: 1, b: 2 }, { a: 3, b: 4 }];

describe('createLazyModule', () => {
  it('loads once, only when it is needed, for everyone who waits', async () => {
    let arrive: (module: string) => void = () => {};
    const importModule = jest.fn(() => new Promise<string>((resolve) => { arrive = resolve; }));
    const lazy = createLazyModule(importModule);
    const off = renderHook(({ enabled }) => lazy.useModule(enabled), { initialProps: { enabled: false } });
    expect(importModule).not.toHaveBeenCalled();
    const first = renderHook(() => lazy.useModule(true));
    const second = renderHook(() => lazy.useModule(true));
    const gone = renderHook(() => lazy.useModule(true));
    gone.unmount();
    expect(first.result.current).toBeNull();
    await act(async () => { arrive('code'); });
    expect([first.result.current, second.result.current, gone.result.current]).toEqual(['code', 'code', null]);
    off.rerender({ enabled: true });
    expect(off.result.current).toBe('code');
    expect(renderHook(() => lazy.useModule(true)).result.current).toBe('code');
    expect(await lazy.load()).toBe('code');
    expect(importModule).toHaveBeenCalledTimes(1);
  });

  it('tells about a failure, and arrives after another try', async () => {
    const error = new Error('offline');
    const importModule = jest.fn(() => Promise.reject<string>(error));
    const lazy = createLazyModule<string>(importModule);
    const onError = jest.fn();
    const { result } = renderHook(() => lazy.useModule(true, onError));
    const gone = renderHook(() => lazy.useModule(true, onError));
    gone.unmount();
    await act(async () => {});
    expect(onError.mock.calls).toEqual([[error]]);
    expect(result.current).toBeNull();
    lazy.importModule = () => Promise.resolve('code');
    await act(async () => { await lazy.load(); });
    expect(result.current).toBe('code');
  });
});

it('stops deferring validation after the engine download fails', async () => {
  const { current, importModule } = formulaEngineModule;
  const onError = jest.fn();
  try {
    formulaEngineModule.current = null;
    formulaEngineModule.importModule = async () => { throw new Error('offline'); };
    const { result } = renderHook(() => useFormulaEngine<Row>({ formulas: true, items, flatColumns, onError }));
    expect(result.current.isLoading).toBe(true);
    await act(async () => {});
    expect(onError).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
  } finally {
    formulaEngineModule.current = current;
    formulaEngineModule.importModule = importModule;
  }
});

describe('useFormulaEngine before the engine is there', () => {
  const { current: engine, importModule } = formulaEngineModule;
  let arrive: () => Promise<void>;
  beforeEach(() => {
    formulaEngineModule.current = null;
    formulaEngineModule.importModule = () => new Promise<FormulaEngineModule>((resolve) => {
      arrive = () => act(async () => { if (engine) resolve(engine); });
    });
  });
  afterEach(async () => {
    await arrive();
    formulaEngineModule.importModule = importModule;
    formulaEngineModule.current = engine;
  });

  const setup = (params: Partial<UseFormulaEngineParams<Row>>) =>
    renderHook((props: Partial<UseFormulaEngineParams<Row>>) => useFormulaEngine<Row>({ formulas: true, items, flatColumns, ...params, ...props }), { initialProps: {} });

  it('keeps formulas, then calculates and reports them with the data as it is by then', async () => {
    const onFormulaRecalc = jest.fn<void, [IRecalcResult]>();
    const { result, rerender } = setup({ initialFormulas: [{ col: 2, row: 0, formula: '=A1+B1' }, { col: 2, row: 1, formula: '=C1*2' }], onFormulaRecalc });
    const waiting = result.current;
    expect(waiting.isLoading).toBe(true);
    expect(waiting.getFormulaValue(2, 0)).toBeNull();
    expect(waiting.getFormulaValue(0, 0)).toBeUndefined();
    expect(waiting.createDetachedEvaluator()).toBeUndefined();
    act(() => result.current.setFormula(2, 1, '=C1*10'));
    expect(result.current.revision).not.toBe(waiting.revision);
    act(() => result.current.setFormula(1, 1, '=A2'));
    act(() => result.current.setFormula(1, 1, null));
    rerender({ items: [{ a: 100, b: 2 }, { a: 3, b: 4 }] });
    expect(onFormulaRecalc).not.toHaveBeenCalled();
    await arrive();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.getAllFormulas()).toHaveLength(2);
    expect([result.current.getFormulaValue(2, 0), result.current.getFormulaValue(2, 1)]).toEqual([102, 1020]);
    expect(onFormulaRecalc.mock.calls.flatMap(([{ updatedCells }]) => updatedCells.map(({ cellKey, newValue }) => [cellKey, newValue]))).toEqual([['2,0', 102], ['2,1', 1020]]);
    expect(result.current.createDetachedEvaluator()?.('=A1', { col: 0, row: 0 }, { col: 0, row: 0 })).toBe(100);
  });

  it('has the formulas of each sheet that was shown, and reads the other sheets', async () => {
    const other = { getCellValue: () => 7, getRowCount: () => 1, getColumnCount: () => 1 };
    const { result, rerender } = setup({ activeSheet: 'one', sheets: { Other: other } });
    act(() => result.current.setFormula(2, 0, '=Other!A1+A1'));
    rerender({ activeSheet: 'two' });
    act(() => result.current.setFormula(2, 1, '=B2'));
    await arrive();
    expect([result.current.getFormula(2, 0), result.current.getFormulaValue(2, 1)]).toEqual([undefined, 4]);
    rerender({ activeSheet: 'one' });
    expect([result.current.getFormulaValue(2, 0), result.current.getFormula(2, 1)]).toEqual([8, undefined]);
  });

  it('finds the formulas in the data', async () => {
    const { result } = setup({ formulasFromData: true, items: [{ a: 1, b: '=A1+1' as unknown as number }] });
    expect([result.current.getFormula(1, 0), result.current.getFormulaValue(1, 0)]).toEqual(['=A1+1', null]);
    await arrive();
    expect(result.current.getFormulaValue(1, 0)).toBe(2);
  });

  it('nothing waits after loadFormulaEngine()', async () => {
    const loading = loadFormulaEngine();
    await arrive();
    await loading;
    const { result } = setup({ initialFormulas: [{ col: 2, row: 0, formula: '=A1+B1' }] });
    expect([result.current.isLoading, result.current.getFormulaValue(2, 0)]).toEqual([false, 3]);
  });
});
