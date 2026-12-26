import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createDataValidator, getCellValue, indexToColumnLetter, isColumnEditable } from '@alaarab/ogrid-core';
import type { IDataValidationContext, IDataValidationRule, IDataValidationFailure, OnValidationFail } from '@alaarab/ogrid-core';
import type { IPasteFormulaSource } from '@alaarab/ogrid-core';
import type { ICellValueChangedEvent, IColumnDef, ISelectionRange, RowId } from '../types';
import { sameOrder } from './useRowIds';
import { useLatestRef } from './useLatestRef';

type Source = ISelectionRange | IPasteFormulaSource;
type PreviewClears<T> = (accepted: (row: number, columnId: string) => boolean) => ICellValueChangedEvent<T>[];

export interface DataValidationState<T> {
  validator: ReturnType<typeof createDataValidator<T>>;
  guard: (event: ICellValueChangedEvent<T>, apply: () => void, api?: boolean, sheetRow?: number) => boolean;
  beginBatch: (begin: () => void, end: () => void, atomic?: boolean) => void;
  endBatch: () => void;
  afterBatch: (action: () => void) => void;
  previewClears: (read: PreviewClears<T>, cutCurrent?: () => boolean) => void;
  watchSource?: (source: Source) => void;
  stage: (action: () => void, event?: ICellValueChangedEvent<T>) => void;
  alert: IDataValidationFailure<T> | null;
  respond: (accept: boolean) => void;
  cancelRemaining?: () => void;
}

interface ValidationChange<T> {
  apply?: () => void;
  event?: ICellValueChangedEvent<T>;
  row?: number;
  api?: boolean;
  approved?: boolean;
}
interface Notice<T> {
  failure: IDataValidationFailure<T>;
  operation?: ValidationBatch<T>;
  respond?: (accept: boolean) => void;
  count: number;
}
interface ValidationBatch<T> {
  notices?: Map<string, Notice<T>>;
  cancelWarnings?: boolean;
  begin: () => void;
  end: () => void;
  changes: ValidationChange<T>[];
  after: (() => void)[];
  clears: PreviewClears<T>[];
  pending: number;
  source?: Source;
  isCurrent?: () => boolean;
  cutCurrent?: () => boolean;
  closed: boolean;
  depth: number;
  failed: boolean;
  atomic: boolean;
}

/** Central mutation gate. Rejected values never enter the undo stack or formula engine. */
export function useDataValidation<T>(params: {
  editKey?: string;
  view?: {
    items: T[]; columns: IColumnDef<T>[]; flatColumns: IColumnDef<T>[];
    getRowId: (item: T) => RowId; rowPlaces: ReadonlyMap<RowId, number>;
    getFormula?: (col: number, row: number) => string | undefined;
    editable?: boolean;
  };
  rules: IDataValidationRule<T>[] | undefined;
  context: IDataValidationContext<T>;
  sheetRow: (item: T, displayRow: number) => number;
  onValidationFail?: OnValidationFail<T>;
}): DataValidationState<T> {
  const validator = useMemo(() => createDataValidator(params.rules ?? [], params.context), [params.rules, params.context]);
  const latest = useLatestRef({ ...params, validator });
  const [notice, setNotice] = useState<Notice<T> | null>(null);
  const queue = useRef<Notice<T>[]>([]);
  const batch = useRef<ValidationBatch<T> | null>(null);
  // A pending warning belongs to the sheet and backend that proposed the edits. Discard
  // the whole proposal, including any source erasures waiting for approval.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a switch invalidates the queue
  useLayoutEffect(() => {
    queue.current = [];
    batch.current = null;
    setNotice(null);
  }, [params.editKey]);
  // Snapshot only when validation actually suspends a write. Sheet coordinates
  // also cover filtered rows and other pages (including Replace all).
  const capture = useCallback((cells: { row: number; col: number }[], source?: Source, edit?: ICellValueChangedEvent<T>) => {
    const { view, sheetRow } = latest.current;
    if (!view) return undefined;
    const positions = source ? [...cells] : cells;
    if (source && 'sheetRows' in source) {
      for (const row of source.sheetRows) for (const col of source.flatCols) positions.push({ row, col });
    } else if (source) {
      const cols = view.columns.slice(source.startCol, source.endCol + 1).map(c => view.flatColumns.findIndex(col => col.columnId === c.columnId));
      for (let r = source.startRow; r <= source.endRow; r++) {
        const item = view.items[r];
        if (item !== undefined) for (const col of cols) positions.push({ row: sheetRow(item, r), col });
      }
    }
    const read = ({ row, col }: { row: number; col: number }) => {
      const { context, view: current } = latest.current;
      const item = context.items[row], column = current?.flatColumns[col];
      if (!current || item === undefined || !column) return [];
      const value = getCellValue<T>(item, context.columns[col] ?? column);
      return [current.getRowId(item), column.columnId, value instanceof Date ? value.getTime() : value,
        current.getFormula?.(col, row), isColumnEditable<T>(column, item)];
    };
    const inputs = positions.map(read);
    const id = edit && view.getRowId(edit.item);
    return () => {
      const now = latest.current.view;
      if (!now || now.editable === false || !sameOrder(view.columns, now.columns, col => col.columnId)
        || !sameOrder(view.flatColumns, now.flatColumns, col => col.columnId)
        || (!edit && !sameOrder(view.items, now.items, view.getRowId))) return false;
      for (const [i, cell] of positions.entries()) {
        const current = read(cell);
        if (!current.length || !inputs[i]?.every((v, j) => Object.is(v, current[j]))) return false;
      }
      if (edit && id !== undefined && view.rowPlaces.has(id)) {
        const row = now.rowPlaces.get(id);
        const item = row === undefined ? undefined : now.items[row];
        if (row === undefined || item === undefined) return false;
        edit.rowIndex = row;
        edit.item = item;
      }
      return true;
    };
  }, [latest]);
  const checkRef = useRef<(operation: ValidationBatch<T>) => void>(() => {});
  const finish = useCallback((operation: ValidationBatch<T>) => {
    if (!operation.closed || operation.pending || operation.isCurrent?.() === false || operation.cutCurrent?.() === false) return;
    checkRef.current(operation);
    if (operation.pending) return;
    operation.begin();
    try {
      if (!operation.atomic || !operation.failed) {
        for (const change of operation.changes) change.apply?.();
        for (const action of operation.after) action();
      }
    } finally { operation.end(); }
  }, []);
  const beginBatch = useCallback((begin: () => void, end: () => void, atomic = false) => {
    if (batch.current) { batch.current.depth++; return; }
    batch.current = { begin, end, changes: [], after: [], clears: [], pending: 0, closed: false, depth: 1, failed: false, atomic };
  }, []);
  const endBatch = useCallback(() => {
    const operation = batch.current;
    if (!operation || --operation.depth > 0) return;
    batch.current = null;
    operation.closed = true;
    finish(operation);
  }, [finish]);
  const afterBatch = useCallback((action: () => void) => {
    if (batch.current) batch.current.after.push(action);
    else action();
  }, []);
  const watchSource = useCallback((source: Source) => { if (batch.current) batch.current.source = source; }, []);
  const previewClears = useCallback((read: PreviewClears<T>, cutCurrent?: () => boolean) => {
    if (!batch.current) return;
    batch.current.clears.push(read);
    batch.current.cutCurrent = cutCurrent;
  }, []);
  const stage = useCallback((action: () => void, event?: ICellValueChangedEvent<T>) => {
    if (batch.current && !batch.current.closed) batch.current.changes.push({ apply: action, event, row: event && latest.current.sheetRow(event.item, event.rowIndex), approved: true });
    else action();
  }, [latest]);
  const decide = useCallback((change: ValidationChange<T>, currentValidator: typeof validator, operation?: ValidationBatch<T>): boolean => {
    const st = latest.current;
    const { event, row = 0, api = false } = change;
    if (!event || change.approved) return true;
    const rule = currentValidator.ruleFor(event.item, event.columnId, row);
    if (!rule || currentValidator.validate(rule, event.newValue, event.columnId, row)) return true;
    const style = rule.errorAlert?.style ?? 'stop';
    const failure: IDataValidationFailure<T> = {
      rule, item: event.item, columnId: event.columnId, rowIndex: row, value: event.newValue, style,
      title: rule.errorAlert?.title || 'Invalid value', message: rule.errorAlert?.message || 'This value does not meet the cell’s data validation rule.',
      source: api ? 'api' : 'interactive',
    };
    const notify = (respond?: (accept: boolean) => void) => {
      const entry = { failure, respond, operation: respond ? operation : undefined, count: 1 };
      if (operation && style !== 'warning') {
        const notices = operation.notices ??= new Map<string, Notice<T>>();
        const first = notices.get(style);
        if (first) { first.count++; return; }
        notices.set(style, entry);
      }
      queue.current.push(entry);
      if (queue.current.length === 1) setNotice(entry);
    };
    const approved = st.onValidationFail?.(failure) === true;
    if (rule.errorAlert?.show === false || style === 'information' || (api && style === 'warning' && approved)) {
      change.approved = true;
      if (!api && rule.errorAlert?.show !== false) notify();
      return true;
    }
    const apply = change.apply;
    change.apply = undefined;
    if (operation && (api || style !== 'warning' || operation.cancelWarnings)) operation.failed = true;
    if (operation?.cancelWarnings && style === 'warning') return false;
    if (!api) {
      if (operation && style === 'warning') operation.pending++;
      const current = !operation && style === 'warning'
        ? capture([{ row, col: st.context.columns.findIndex(c => c.columnId === event.columnId) }], undefined, event) : undefined;
      notify(style === 'warning' ? (accept) => {
        if (operation) {
          if (accept) { change.apply = apply; change.approved = true; }
          else operation.failed = true;
          operation.pending--;
          finish(operation);
        } else if (accept && (!current || current())) apply?.();
      } : undefined);
    }
    return false;
  }, [latest, finish, capture]);
  checkRef.current = operation => {
    const st = latest.current;
    if (!st.rules?.length) return;
    // Recheck survivors after a rejection: their dependencies now see the
    // original value of the rejected cell. Each pass removes at least one write.
    let removed: boolean;
    do {
      const entries = operation.changes.filter(change => change.apply && change.event);
      const clears = operation.clears.flatMap(read => read((row, id) => entries.some(change => change.row === row && change.event?.columnId === id)));
      const changes = [...entries, ...clears.map(event => ({ event, row: st.sheetRow(event.item, event.rowIndex) }))].map(change => ({
        col: st.context.columns.findIndex(col => col.columnId === change.event?.columnId), row: change.row ?? 0, value: change.event?.newValue,
      }));
      const currentValidator = createDataValidator(st.rules ?? [], {
        ...st.context,
        getValue: (col, row, sheet) => {
          if (!sheet && st.context.evaluateFormula) { const cell = { col, row }; return st.context.evaluateFormula(`=${indexToColumnLetter(col)}${row + 1}`, cell, cell, { changes }); }
          const candidate = !sheet && changes.find(change => change.col === col && change.row === row);
          if (candidate) return candidate.value;
          const item = st.context.items[row], column = st.context.columns[col];
          return st.context.getValue ? st.context.getValue(col, row, sheet) : !sheet && item !== undefined && column ? getCellValue(item, column) : undefined;
        },
        evaluateFormula: st.context.evaluateFormula && ((formula, anchor, cell, proposed) => st.context.evaluateFormula?.(formula, anchor, cell, { ...proposed, changes })),
        resolveSource: st.context.resolveSource && ((source, anchor, cell) => st.context.resolveSource?.(source, anchor, cell, changes)),
      });
      removed = false;
      for (const change of operation.changes) if (change.apply && !decide(change, currentValidator, operation)) removed = true;
      if (operation.pending) operation.isCurrent ??= capture(changes, operation.source);
    } while (removed && !operation.pending);
  };
  const guard = useCallback((event: ICellValueChangedEvent<T>, apply: () => void, api = false, sheetRow?: number): boolean => {
    const st = latest.current;
    const change = { event, apply, api, row: sheetRow ?? st.sheetRow(event.item, event.rowIndex) };
    if (batch.current && !batch.current.closed) { batch.current.changes.push(change); return true; }
    if (!decide(change, st.validator)) return false;
    apply(); return true;
  }, [latest, decide]);
  const respond = useCallback((accept: boolean) => {
    // A late click from a dismissed dialog must not answer a newer warning.
    if (!notice || queue.current[0] !== notice) return;
    const pending = queue.current.shift();
    pending?.respond?.(accept);
    setNotice(queue.current[0] ?? null);
  }, [notice]);
  const cancelWarnings = useCallback(() => {
    const operation = queue.current[0]?.operation;
    if (!operation) return;
    operation.cancelWarnings = true;
    const pending = queue.current.filter(entry => entry.operation === operation && entry.respond);
    queue.current = queue.current.filter(entry => entry.operation !== operation || !entry.respond);
    for (const entry of pending) entry.respond?.(false);
    setNotice(queue.current[0] ?? null);
  }, []);
  const cancelRemaining = notice?.respond && (notice.operation?.pending ?? 0) > 1 ? cancelWarnings : undefined;
  const alert = notice && (notice.count === 1 ? notice.failure : {
    ...notice.failure, message: `${notice.count} cells failed validation. ${notice.failure.message}`,
  });
  return { validator, guard, alert, respond, cancelRemaining, beginBatch, endBatch, afterBatch, previewClears, watchSource, stage };
}

/** OGrid uses sheet data; stand-alone DataGridTable can use its displayed data. */
export function validationContextFor<T>(context: IDataValidationContext<T> | undefined, items: T[], columns: IDataValidationContext<T>['columns']): IDataValidationContext<T> {
  return context ?? { items, columns, getValue: (col, row) => {
    const item = items[row], column = columns[col];
    return item !== undefined && column ? getCellValue(item, column) : undefined;
  } };
}
