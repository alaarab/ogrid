import type { ICellAddress, ICellRange, IFormulaTable } from './types';

const PIECES = /'.|\[((?:'.|[^[\]'])*)\]/gs;

/** Rows of a table that `#Data` and the like stand for, or none when it has no such rows. */
function rowsOf({ start, end, headerRow = true, totalsRow = false }: IFormulaTable, area: string, row: number | undefined): readonly number[] {
  const [top, bottom] = [start.row + (headerRow ? 1 : 0), end.row - (totalsRow ? 1 : 0)];
  switch (area) {
    case '#all': return [start.row, end.row];
    case '#headers': return headerRow ? [start.row] : [];
    case '#totals': return totalsRow ? [end.row] : [];
    case '#data': return [top, bottom];
    default: return row !== undefined && row >= top && row <= bottom ? [row] : [];
  }
}

/**
 * The cells of `Sales[[#Headers],[Net]:[Gross]]` in a formula at `cell`. The
 * name of the table can be left out in its own cells. Undefined when there is
 * no such table, and null when it has no such column or rows.
 */
export function tableCells(text: string, tables: readonly IFormulaTable[], cell: ICellAddress | undefined): ICellRange | null | undefined {
  const at = text.indexOf('[');
  const name = (at < 0 ? text : text.slice(0, at)).toLowerCase();
  const table = tables.find(name ? (each) => each.name.toLowerCase() === name
    : ({ sheet, start, end }) => cell && sheet === cell.sheet && cell.row >= start.row && cell.row <= end.row && cell.col >= start.col && cell.col <= end.col);
  if (!table) return undefined;
  let inner = at < 0 ? '' : text.slice(at + 1, -1).trim();
  const isOwnRow = inner.startsWith('@');
  if (isOwnRow) inner = inner.slice(1);
  const nested = [...inner.matchAll(PIECES)].flatMap(([, piece]) => piece === undefined ? [] : [piece]);
  const pieces = (nested.length ? nested : [inner]).map((piece) => piece.trim()).filter(Boolean);
  const isArea = (piece: string) => piece.startsWith('#');
  const areas = isOwnRow ? ['#this row'] : pieces.filter(isArea).map((piece) => piece.toLowerCase());
  const columns = pieces.filter((piece) => !isArea(piece)).map((piece) => {
    const column = piece.replace(/'(.)/gs, '$1').toLowerCase();
    return table.columns.findIndex((each) => each.trim().toLowerCase() === column);
  });
  const rows = (areas.length ? areas : ['#data']).flatMap((area) => rowsOf(table, area, cell?.row));
  if (!rows.length || columns.includes(-1)) return null;
  const place = (col: number, row: number): ICellAddress => ({ col, row, absCol: true, absRow: true, ...(table.sheet === undefined ? {} : { sheet: table.sheet }) });
  const [first = 0, last = columns.length ? first : table.columns.length - 1] = columns;
  return {
    start: place(table.start.col + Math.min(first, last), Math.min(...rows)),
    end: place(table.start.col + Math.max(first, last), Math.max(...rows)),
  };
}
