// What happens to a workbook when rows or columns come or go, or a sheet is
// renamed or removed, or a table changes. Every change is a Move. Open sheets follow it at once;
// sheets nobody opened, and parts of the file such as charts, follow when
// they are read or saved.

import { encodeRange, MAX_COLUMN, MAX_ROW, parseRange, parseRanges, type Range } from './address';
import { FormulaValue, setOwnValue, type Cell, type SharedFormula, type Stored } from './cells';
import { shiftDrawing } from './drawing';
import { followCells, mapReferences, moveIndex, moveSpan, retargetSheet, shiftReferences, translateFormula, type Axis, type CellPlaces, type ReferenceEnd } from './references';
import type { SheetContent } from './sheetContent';
import { followTable, type TableMove } from './tableReferences';
import type { ConditionalFormattingRule } from './types';
import { decodeXml, isElement, localName, parseXml, textOf, xmlOf, type XmlElement, type XmlNode } from './xml';

export interface ShiftMove { kind: 'shift'; sheetId: number; sheet: string; axis: Axis; at: number; count: number }
export type Move =
  | ShiftMove
  | { kind: 'rename'; sheetId: number; sheet: string; to: string }
  | { kind: 'remove'; sheetId: number; sheet: string }
  | { kind: 'cells'; sheetId: number; sheet: string; places: CellPlaces }
  | TableMove;

const FIRST_CELL = { row: 1, col: 1 };
const escaped = (name: string) => name.toLowerCase().replace(/'/g, "''");

/** A formula after a move. `owner` is the id of the sheet it is on, and `cell` its place there if it is the formula of a single cell. */
export function followMove(formula: string, owner: number | undefined, move: Move, cell?: { row: number; col: number }): string {
  if (move.kind === 'table') return followTable(formula, owner, move, cell);
  const own = owner === move.sheetId;
  if (!own && !formula.toLowerCase().includes(escaped(move.sheet))) return formula;
  if (move.kind === 'cells') return followCells(formula, own ? move.sheet : '', move.sheet, move.places, !cell);
  if (move.kind === 'shift') return shiftReferences(formula, own ? move.sheet : '', move.sheet, move.axis, move.at, move.count);
  return retargetSheet(formula, move.sheet, move.kind === 'rename' ? move.to : undefined);
}

/** A block of cells after rows or columns of its own sheet moved. */
export function moveRange(range: Range, { axis, at, count }: ShiftMove): Range | undefined {
  if (axis === 'row') {
    if (range.top === 1 && range.bottom === MAX_ROW) return range;
    const next = moveSpan(range.top, range.bottom, at, count, MAX_ROW);
    return next && { ...range, top: next[0], bottom: next[1] };
  }
  if (range.left === 1 && range.right === MAX_COLUMN) return range;
  const next = moveSpan(range.left, range.right, at, count, MAX_COLUMN);
  return next && { ...range, left: next[0], right: next[1] };
}

/** A list of ranges as text, such as a rule's `sqref` or a print area. */
const moveAreas = (text: string, move: ShiftMove, separator = ' ') => text.split(separator === ' ' ? /\s+/ : separator)
  .map((part) => followMove(part, move.sheetId, move)).filter((part) => part && !part.includes('#REF!')).join(separator);

// ---- Shared formulas ----------------------------------------------------------

type Follow = (cell: Cell, stored: FormulaValue, source: SharedFormula) => string | SharedFormula;

/** Cells of one shared formula mostly move as a block and can go on sharing it. Only those at the edge get a formula of their own. */
function followShared(owner: number, move: Move): Follow {
  if (move.kind === 'cells') return (cell, stored, source) => {
    const text = stored.textAt(cell.row, cell.col);
    const next = followMove(text, owner, move, cell);
    return next === text ? source : next;
  };
  if (move.kind !== 'shift') {
    const done = new Map<SharedFormula, SharedFormula>();
    return (_cell, _stored, source) => {
      const next = done.get(source) ?? { ...source, text: followMove(source.text, owner, move, source) };
      done.set(source, next);
      return next;
    };
  }
  const { axis, at, count, sheet } = move;
  const own = owner === move.sheetId;
  /** First index that moves rather than stays or goes. */
  const edge = count > 0 ? at : at - count;
  interface Plan { ends: Array<{ index: number; fixed: boolean }>; moved?: SharedFormula }
  const plans = new Map<SharedFormula, Plan>();
  const planOf = (source: SharedFormula): Plan => {
    const known = plans.get(source);
    if (known) return known;
    const ends: Plan['ends'] = [];
    const note = (end: ReferenceEnd | undefined) => {
      const index = end?.[axis];
      if (end && index !== undefined) ends.push({ index, fixed: axis === 'row' ? end.rowFixed : end.colFixed });
    };
    mapReferences(source.text, (ref) => {
      if ((ref.sheet?.toLowerCase() ?? (own ? sheet.toLowerCase() : '')) === sheet.toLowerCase()) { note(ref.start); note(ref.end); }
      return ref;
    });
    const plan = { ends };
    plans.set(source, plan);
    return plan;
  };
  return (cell, stored, source) => {
    const plan = planOf(source);
    const offset = cell[axis] - source[axis];
    const places = plan.ends.map(({ index, fixed }) => ({ fixed, index: fixed ? index : index + offset }));
    if ((!own || cell[axis] < at) && places.every(({ index }) => index > 0 && index < at)) return source;
    const text = () => followMove(stored.textAt(cell.row, cell.col), owner, move);
    // The group moves with its formula: what is relative goes along, what is fixed must still exist.
    if ((own && cell[axis] < edge) || !places.every(({ index, fixed }) => index >= edge || (fixed && index > 0 && index < at))) return text();
    plan.moved ??= { row: cell.row, col: cell.col, text: text(), ...(own ? { [axis]: cell[axis] + count } : {}) };
    return plan.moved;
  };
}

/** Excel records a deleted what-if input with del1 or del2 instead of an address. */
function moveDataTable(attrs: Readonly<Record<string, string>>, move: ShiftMove): Record<string, string> {
  const next = { ...attrs };
  if (attrs.ref) next.ref = moveAreas(attrs.ref, move);
  for (const key of ['r1', 'r2'] as const) {
    const input = attrs[key];
    if (!input) continue;
    const address = moveAreas(input, move);
    if (address) next[key] = address;
    else {
      delete next[key];
      next[key === 'r1' ? 'del1' : 'del2'] = '1';
    }
  }
  return next;
}

function followFormulas(content: SheetContent, move: Move): void {
  const owner = content.worksheet.id;
  const shift = owner === move.sheetId && move.kind === 'shift' ? move : undefined;
  const shared = followShared(owner, move);
  for (const row of content.rows.list()) for (const cell of row.cells) {
    const stored: Stored | undefined = cell?.stored;
    if (!cell || !(stored instanceof FormulaValue)) continue;
    const source = typeof stored.source === 'string' ? followMove(stored.source, owner, move, cell) : shared(cell, stored, stored.source);
    let { array, attrs } = stored;
    if (shift && array) {
      const range = parseRange(array);
      if (range && moveIndex(cell[shift.axis], shift.at, shift.count) === undefined) {
        // The owner is going away. Its cached children still have their original addresses.
        for (const { cells } of content.rows.within(range.top, range.bottom)) {
          for (const child of cells.slice(range.left - 1, range.right)) {
            if (child && child.stored !== null && !(child.stored instanceof FormulaValue)) setOwnValue(child, null);
          }
        }
        continue;
      }
      if (range) array = encodeRange(moveRange(range, shift) ?? range);
    }
    if (shift && attrs?.t === 'dataTable') attrs = moveDataTable(attrs, shift);
    if (source !== stored.source || array !== stored.array || attrs !== stored.attrs) cell.stored = stored.with({ source, array, attrs });
  }
}

// ---- Rules whose formulas are written for the first cell they cover -----------------

/** Where the first cell of a moved rule was before, so its formulas can be read from there. */
function oldPlace(index: number, { at, count }: ShiftMove): number {
  return index < at ? index : index - count;
}

function followRule(from: { row: number; col: number }, to: Range, owner: number, move: ShiftMove): (formula: string) => string {
  const row = move.axis === 'row' ? oldPlace(to.top, move) : to.top;
  const col = move.axis === 'col' ? oldPlace(to.left, move) : to.left;
  return (formula) => followMove(translateFormula(formula, row - from.row, col - from.col), owner, move);
}

function changeFormulas(rule: ConditionalFormattingRule, change: (formula: string) => string): ConditionalFormattingRule {
  return {
    ...rule,
    ...(rule.formulae ? { formulae: rule.formulae.map((formula) => typeof formula === 'string' ? change(formula) : formula) } : {}),
    ...(rule.cfvo ? { cfvo: rule.cfvo.map((value) => value.type === 'formula' && typeof value.value === 'string' ? { ...value, value: change(value.value) } : value) } : {}),
  };
}

function followRules(content: SheetContent, move: Move): void {
  const { id } = content.worksheet;
  const own = move.kind === 'shift' && move.sheetId === id;
  const follow = (formula: string) => followMove(formula, id, move);
  content.validations.entries = content.validations.entries.flatMap((entry) => {
    const ranges = own ? entry.ranges.flatMap((range) => moveRange(range, move) ?? []) : entry.ranges;
    const first = ranges[0];
    if (!first) return [];
    const change = own ? followRule(entry.origin, first, id, move) : follow;
    const formulae = entry.rule.formulae?.map((formula) => typeof formula === 'string' && !formula.startsWith('"') ? change(formula) : formula);
    return [{ ...entry, ranges, origin: own ? { row: first.top, col: first.left } : entry.origin, rule: { ...entry.rule, ...(formulae ? { formulae } : {}) } }];
  });
  content.conditionalFormattings = content.conditionalFormattings.flatMap((block) => {
    if (!own) return [{ ...block, rules: block.rules.map((rule) => changeFormulas(rule, follow)) }];
    const ref = moveAreas(block.ref, move);
    const [before, after] = [parseRanges(block.ref)[0], parseRanges(ref)[0]];
    if (!before || !after) return [];
    const change = followRule({ row: before.top, col: before.left }, after, id, move);
    return [{ ...block, ref, rules: block.rules.map((rule) => changeFormulas(rule, change)) }];
  });
}

// ---- The edited sheet itself ----------------------------------------------------

function moveCells(content: SheetContent, { axis, at, count }: ShiftMove): void {
  const { rows } = content;
  if (axis === 'row') {
    rows.replace(rows.list().filter((row) => {
      const next = moveIndex(row.index, at, count);
      if (next === undefined || next > MAX_ROW) return false;
      row.index = next;
      return true;
    }));
  } else {
    content.width = 0;
    for (const { cells } of rows.list()) {
      if (cells.length >= at) {
        if (count > 0) cells.splice(at - 1, 0, ...new Array<undefined>(count));
        else cells.splice(at - 1, -count);
        for (let i = at - 1; i < cells.length; i++) {
          const cell: { col: number } | undefined = cells[i];
          if (cell) cell.col = i + 1;
        }
        if (cells.length > MAX_COLUMN) cells.length = MAX_COLUMN;
        // Holes at the end would count as cells.
        while (cells.length && !cells[cells.length - 1]) cells.pop();
      }
      if (cells.length > content.width) content.width = cells.length;
    }
    const move = <V>(entries: Iterable<[number, V]>) => [...entries].flatMap(([column, value]): Array<[number, V]> => {
      const next = moveIndex(column, at, count);
      return next === undefined ? [] : [[next, value]];
    });
    const keys = move([...content.columnKeys].map(([key, column]) => [column, key]));
    content.columnKeys.clear();
    for (const [column, key] of keys) content.columnKeys.set(key, column);
    const headers = move(content.columnHeaders);
    content.columnHeaders.clear();
    for (const [column, header] of headers) content.columnHeaders.set(column, header);
    content.columns.runs = content.columns.runs.flatMap((run) => {
      // New columns start plain, also in the middle of a run.
      const pieces = count > 0 && run.min < at && run.max >= at ? [{ ...run, max: at - 1 }, { ...run, min: at }] : [run];
      return pieces.flatMap((piece) => {
        const next = moveSpan(piece.min, piece.max, at, count, MAX_COLUMN);
        if (!next) return [];
        return [{ ...piece, min: next[0], max: run.max === MAX_COLUMN && piece.max === MAX_COLUMN ? MAX_COLUMN : next[1] }];
      });
    });
  }
  // What hangs on a cell moved with it, or goes with it.
  const isGone = (cell: Cell) => content.rows.get(cell.row)?.cells[cell.col - 1] !== cell;
  for (const map of [content.links.cells, content.notes.cells, content.threads, content.cellMetadata]) {
    for (const cell of map.keys()) if (isGone(cell)) map.delete(cell);
  }
}

function moveSheet(content: SheetContent, move: ShiftMove): void {
  const { axis, at, count } = move;
  moveCells(content, move);
  content.merges.replace(content.merges.list.flatMap((range) => {
    const next = moveRange(range, move);
    return next && (next.top !== next.bottom || next.left !== next.right) ? [next] : [];
  }));
  content.links.ranges = content.links.ranges.flatMap(({ range, link }) => {
    const next = moveRange(range, move);
    return next ? [{ range: next, link }] : [];
  });
  content.views = content.views.map((view) => {
    const corner = view.topLeftCell && moveAreas(view.topLeftCell, move);
    const active = view.activeCell && moveAreas(view.activeCell, move);
    const next = { ...view, topLeftCell: corner || undefined, activeCell: active || undefined };
    if (view.state !== 'frozen') return next;
    const key = axis === 'row' ? 'ySplit' : 'xSplit';
    const split = view[key] ?? 0;
    return { ...next, [key]: count > 0 ? split + (at <= split ? count : 0) : split - Math.max(0, Math.min(-count, split - at + 1)) };
  });
  const { pageSetup } = content;
  const { printArea, printTitlesRow, printTitlesColumn } = pageSetup;
  if (printArea) pageSetup.printArea = moveAreas(printArea, move, '&&') || undefined;
  if (printTitlesRow) pageSetup.printTitlesRow = moveAreas(printTitlesRow, move) || undefined;
  if (printTitlesColumn) pageSetup.printTitlesColumn = moveAreas(printTitlesColumn, move) || undefined;
  const key = axis === 'row' ? 'rowBreaks' : 'columnBreaks';
  content[key] = content[key].flatMap((item) => {
    const id = moveIndex(item.id, at, count);
    return id === undefined ? [] : [{ ...item, id }];
  });
  if (content.autoFilter) {
    const before = parseRange(content.autoFilter);
    const after = before && moveRange(before, move);
    content.autoFilter = after && encodeRange(after);
    content.filterNode = before && after && content.filterNode ? moveFilter(content.filterNode, before, move) : undefined;
  }
  shiftDrawing(content.drawing, axis, at, count);
  content.tables = content.tables.filter((table) => table.move(move));
}

/** Filter criteria name their column by its place in the filtered range. */
export function moveFilter(filter: XmlElement, before: Range, move: ShiftMove): XmlElement {
  const after = moveRange(before, move);
  if (!after) return filter;
  return {
    ...filter,
    attrs: { ...filter.attrs, ref: encodeRange(after) },
    children: filter.children.flatMap((node): XmlNode[] => {
      if (!isElement(node)) return [node];
      if (localName(node) !== 'filterColumn') return [moveMarkup(node, move.sheetId, move)];
      if (move.axis === 'row') return [node];
      const column = moveIndex(before.left + Number(node.attrs.colId), move.at, move.count);
      return column === undefined ? [] : [{ ...node, attrs: { ...node.attrs, colId: String(column - after.left) } }];
    }),
  };
}

// ---- Markup this package carries along ---------------------------------------------

const AREA_ATTRIBUTES = new Set(['ref', 'sqref', 'r', 'activeCell', 'topLeftCell']);
const FORMULA_ELEMENTS = new Set(['f', 'formula', 'formula1', 'formula2']);
/** Cells that form controls and text boxes are tied to. */
const FORMULA_ATTRIBUTES = new Set(['fmlaLink', 'fmlaRange', 'fmlaTxbx', 'textlink']);

/** Follow a move through markup nobody modeled: ranges in attributes and formulas in elements. */
export function moveMarkup(node: XmlElement, owner: number | undefined, move: Move): XmlElement {
  const name = localName(node);
  const attrs = { ...node.attrs };
  const own = move.kind === 'shift' && move.sheetId === owner;
  for (const key in attrs) {
    const value = attrs[key] as string;
    const local = localName(key);
    // A range next to a sheet name belongs to that sheet.
    const mine = attrs.sheet === undefined ? own : move.kind === 'shift' && attrs.sheet.toLowerCase() === move.sheet.toLowerCase();
    if (FORMULA_ATTRIBUTES.has(local) && value) attrs[key] = followMove(value, owner, move);
    if (mine && AREA_ATTRIBUTES.has(local) && !key.startsWith('xmlns') && parseRanges(value).length) attrs[key] = moveAreas(value, move as ShiftMove) || value;
  }
  if (move.kind === 'rename' && attrs.sheet?.toLowerCase() === move.sheet.toLowerCase()) attrs.sheet = move.to;
  if (FORMULA_ELEMENTS.has(name)) return { ...node, attrs, children: [followMove(textOf(node), owner, move)] };
  if (name === 'sqref' && own) return { ...node, attrs, children: [moveAreas(textOf(node), move as ShiftMove)] };
  return { ...node, attrs, children: node.children.map((item) => isElement(item) ? moveMarkup(item, owner, move) : item) };
}

/** Source text to look for sheet names in. Programs differ in what they escape: O'Brien may be O&apos;Brien or O&#39;Brien. */
const readable = (xml: string) => decodeXml(xml).toLowerCase();

/**
 * Whether formulas in source text refer to what moved: a table, or a sheet as in
 * One!A1, 'One more'!A1 or One:Two!A1. A sheet called "One" isn't found in "standalone".
 */
export function isAffected(xml: string, moves: readonly Move[]): boolean {
  const text = readable(xml);
  const names = new Set(moves.flatMap((move) => move.kind === 'table' ? [move.table.toLowerCase()] : ['!', "'!", ':'].map((end) => escaped(move.sheet) + end)));
  return [...names].some((name) => text.includes(name));
}

/** The same for source text, which stays exactly as it is when nothing in it moves. */
export function moveXml(xml: string, owner: number | undefined, move: Move): string {
  if (move.kind === 'table') {
    if (!readable(xml).includes(move.table.toLowerCase())) return xml;
  } else if (move.sheetId !== owner) {
    // In a formula, or by itself as in a pivot table's source.
    const text = readable(xml);
    if (!text.includes(move.sheet.toLowerCase()) && !text.includes(escaped(move.sheet))) return xml;
  }
  const before = parseXml(xml);
  const after = moveMarkup(before, owner, move);
  return xmlOf(before) === xmlOf(after) ? xml : xmlOf(after);
}

/** Bring a sheet's content up to date with one move. */
export function applyMove(content: SheetContent, move: Move): void {
  const { id } = content.worksheet;
  followFormulas(content, move);
  followRules(content, move);
  const followLink = <T extends { target: string }>(link: T): T => link.target.startsWith('#') ? { ...link, target: `#${followMove(link.target.slice(1), id, move, FIRST_CELL)}` } : link;
  for (const [cell, link] of content.links.cells) content.links.cells.set(cell, followLink(link));
  content.links.ranges = content.links.ranges.map(({ range, link }) => ({ range, link: followLink(link) }));
  if (content.source) {
    content.source = { ...content.source, sections: content.source.sections.map((section) => section.print === undefined ? { ...section, raw: moveXml(section.raw, id, move) } : section) };
  }
  for (const table of content.tables) table.follow((formula) => followMove(formula, id, move, { row: table.range.top, col: table.range.left }));
  if (move.kind === 'shift' && move.sheetId === id) moveSheet(content, move);
}

const hasValue = (cell: Cell | undefined) => cell !== undefined && cell.stored !== null;

/** Whether rows or columns can go in without pushing a value off the end of the sheet. Empty cells there can go, whatever they look like. */
export function hasRoom({ rows, width }: SheetContent, axis: Axis, count: number): boolean {
  const last = (axis === 'row' ? MAX_ROW : MAX_COLUMN) - count;
  if (axis === 'row') return rows.last <= last || ![...rows.within(last + 1, MAX_ROW)].some((row) => row.cells.some(hasValue));
  return width <= last || !rows.list().some(({ cells }) => cells.length > last && cells.slice(Math.max(0, last)).some(hasValue));
}
