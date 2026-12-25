// Names for ranges, constants and formulas. The text is kept as Excel stores
// it; ranges are read out of it when asked.

import { columnLetter, contains, encodeAddress, intersects, MAX_COLUMN, MAX_ROW, parseRange, quoteSheet, subtract, type Range } from './address';
import { mapReferences } from './references';
import type { Workbook } from './workbook';
import type { Worksheet } from './worksheet';

export interface DefinedName {
  name: string;
  /** What the name stands for, without "=": `Sheet1!$A$1:$A$9`, `0.21`, `SUM(Data!$B:$B)`. */
  formula: string;
  /** Id of the only sheet that knows the name; undefined for the whole workbook. */
  sheetId?: number;
  hidden?: boolean;
  comment?: string;
  /** Attributes with no field of their own. */
  attrs?: Record<string, string>;
}

/** Split `A!$A$1,'B,C'!$B$2` at the commas between references. */
export function splitUnion(formula: string): string[] {
  return formula.match(/(?:'(?:[^']|'')*'|[^',])+/g)?.map((part) => part.trim()) ?? [];
}

const target = (reference: string): { sheet: string; range: Range } | undefined => {
  const at = reference.lastIndexOf('!');
  const range = at < 0 ? undefined : parseRange(reference);
  return range && { sheet: reference.slice(0, at).replace(/^'|'$/g, '').replace(/''/g, "'"), range };
};

export class DefinedNames {
  /** @internal */ entries: DefinedName[] = [];
  /** Entries by scope and name, for the list as it was when this was made. */
  private index: { entries: DefinedName[]; count: number; byKey: Map<string, DefinedName> } | undefined;

  constructor(private readonly workbook: Workbook) {}

  private idOf(scope: string | undefined): number | undefined {
    if (scope === undefined) return undefined;
    const sheet = this.workbook.getWorksheet(scope);
    if (!sheet) throw new Error(`No worksheet named ${scope}`);
    return sheet.id;
  }

  /** A name by itself, or the one only a given sheet knows. */
  get(name: string, scope?: string): DefinedName | undefined {
    const keyOf = (sheetId: number | undefined, own: string) => `${sheetId ?? ''}!${own.toLowerCase()}`;
    if (this.index?.entries !== this.entries) this.index = { entries: this.entries, count: 0, byKey: new Map() };
    const { index } = this;
    for (; index.count < this.entries.length; index.count++) {
      const entry = this.entries[index.count] as DefinedName;
      const key = keyOf(entry.sheetId, entry.name);
      if (!index.byKey.has(key)) index.byKey.set(key, entry);
    }
    return index.byKey.get(keyOf(this.idOf(scope), name));
  }

  /** Give a name to a formula, a constant or a range, replacing what it stood for. */
  set(name: string, formula: string, scope?: string): void {
    if (!/^[\p{L}_\\][\p{L}\p{N}_.\\?]*$/u.test(name) || parseRange(name)) throw new Error(`Invalid defined name: ${name}`);
    const existing = this.get(name, scope);
    const text = formula.replace(/^=/, '');
    if (existing) existing.formula = text;
    else this.entries.push({ name, formula: text, ...(scope === undefined ? {} : { sheetId: this.idOf(scope) }) });
  }

  /** Add cells to a name, e.g. `add('Sheet1!A1:B2', 'Totals')`. A name can cover several ranges. */
  add(reference: string, name: string): void {
    const existing = this.get(name);
    const found = target(reference);
    if (!found) throw new Error(`A named range needs its sheet, as in Sheet1!A1: ${reference}`);
    const text = absoluteReference(found.sheet, found.range);
    const parts = existing ? splitUnion(existing.formula) : [];
    if (parts.includes(text)) return;
    this.set(name, [...parts, text].join(','));
  }

  /** Take cells off a name; the name goes when nothing is left. */
  remove(reference: string, name: string): void {
    const existing = this.get(name);
    const found = target(reference);
    if (!existing || !found) return;
    const parts = splitUnion(existing.formula).flatMap((part) => {
      const area = target(part);
      if (!area || area.sheet.toLowerCase() !== found.sheet.toLowerCase() || !intersects(area.range, found.range)) return [part];
      return subtract(area.range, found.range).map((range) => absoluteReference(area.sheet, range));
    });
    if (parts.length) existing.formula = parts.join(',');
    else this.delete(name);
  }

  delete(name: string, scope?: string): void {
    const existing = this.get(name, scope);
    this.entries = this.entries.filter((entry) => entry !== existing);
  }

  /** The ranges a name covers; empty for a constant or a formula. Without a scope, a name of the whole workbook comes first. */
  getRanges(name: string, scope?: string): { name: string; ranges: string[] } {
    const entry = this.get(name, scope) ?? (scope === undefined ? this.entries.find((other) => other.name.toLowerCase() === name.toLowerCase()) : undefined);
    return { name, ranges: rangesOf(entry) };
  }
  /** The names a sheet knows. Its own hide those of the workbook, and it doesn't know those of other sheets. */
  knownOn({ id }: Worksheet): DefinedName[] {
    const known = new Map<string, DefinedName>();
    for (const scope of [undefined, id]) for (const entry of this.entries) if (entry.sheetId === scope) known.set(entry.name.toLowerCase(), entry);
    return [...known.values()];
  }
  /** Those that stand for a range, with the first one of each. */
  rangesOn(sheet: Worksheet): Record<string, string> {
    return Object.fromEntries(this.knownOn(sheet).flatMap((entry) => rangesOf(entry).slice(0, 1).map((range) => [entry.name, range])));
  }
  /** Every name with its ranges. */
  get model(): Array<{ name: string; ranges: string[] }> {
    return this.entries.map((entry) => ({ name: entry.name, ranges: rangesOf(entry) }));
  }
  [Symbol.iterator](): Iterator<DefinedName> {
    return this.entries[Symbol.iterator]();
  }

  /** @internal */
  namesAt(sheet: Worksheet, row: number, col: number): string[] {
    return this.entries.filter((entry) => rangesOf(entry).some((reference) => {
      const found = target(reference);
      return found && found.sheet.toLowerCase() === sheet.name.toLowerCase() && contains(found.range, row, col);
    })).map(({ name }) => name);
  }

  /** @internal Rewrite what every name stands for; undefined drops the name. */
  update(change: (entry: DefinedName) => string | undefined): void {
    this.entries = this.entries.flatMap((entry) => {
      const formula = change(entry);
      return formula === undefined ? [] : [{ ...entry, formula }];
    });
  }
}

function rangesOf(entry: DefinedName | undefined): string[] {
  if (!entry) return [];
  const parts = splitUnion(entry.formula);
  // Only a list of plain references is a range; `Sheet1!$A$1*2` is a formula.
  return parts.every((part) => target(part) && mapReferences(part, () => undefined).endsWith('!#REF!')) ? parts : [];
}

/** `Sheet1!$A$1:$B$2`, or `Sheet1!$A:$B` for whole columns. */
export function absoluteReference(sheet: string, { top, left, bottom, right }: Range): string {
  const cell = (row: number, col: number) => encodeAddress(row, col).replace(/^([A-Z]+)/, '$$$1$$');
  if (top === 1 && bottom === MAX_ROW) return `${quoteSheet(sheet)}!$${columnLetter(left)}:$${columnLetter(right)}`;
  if (left === 1 && right === MAX_COLUMN) return `${quoteSheet(sheet)}!$${top}:$${bottom}`;
  const first = cell(top, left);
  return `${quoteSheet(sheet)}!${top === bottom && left === right ? first : `${first}:${cell(bottom, right)}`}`;
}
