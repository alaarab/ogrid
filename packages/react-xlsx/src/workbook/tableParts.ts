// Tables as Excel files describe them.

import { encodeRange, parseRange } from './address';
import { MAIN_NS } from './styles';
import { Table, totalsFormula } from './tables';
import type { TableColumn, TotalsRowFunction } from './types';
import type { Worksheet } from './worksheet';
import { child, decodeExcelText, element, flag, isElement, isOn, kids, localName, parseXml, tag, textOf, escapeText, xmlOf, XML_HEADER, type XmlElement } from './xml';

export function readTable(worksheet: Worksheet, part: string, xml: string): Table | undefined {
  const node = parseXml(xml);
  const { attrs } = node;
  const range = parseRange(attrs.ref ?? '');
  if (!range) return undefined;
  const info = child(node, 'tableStyleInfo');
  const filter = child(node, 'autoFilter');
  const nodes = kids(child(node, 'tableColumns'), 'tableColumn');
  const hidden = new Set(kids(filter, 'filterColumn').filter((item) => isOn(item.attrs.hiddenButton)).map((item) => Number(item.attrs.colId)));
  const columns = nodes.map((item, i): TableColumn => {
    const text = (name: string) => { const inner = child(item, name); return inner && textOf(inner); };
    const [formula, totalsRowFormula] = [text('calculatedColumnFormula'), text('totalsRowFormula')];
    return {
      name: decodeExcelText(item.attrs.name ?? ''),
      ...(filter ? { filterButton: !hidden.has(i) } : {}),
      ...(item.attrs.totalsRowLabel === undefined ? {} : { totalsRowLabel: decodeExcelText(item.attrs.totalsRowLabel) }),
      ...(item.attrs.totalsRowFunction ? { totalsRowFunction: item.attrs.totalsRowFunction as TotalsRowFunction } : {}),
      ...(totalsRowFormula ? { totalsRowFormula } : {}), ...(formula ? { formula } : {}),
    };
  });
  const table = new Table(worksheet, attrs.name ?? attrs.displayName ?? '', range, columns, {
    displayName: attrs.displayName ?? attrs.name ?? '', headerRow: attrs.headerRowCount !== '0', totalsRow: Number(attrs.totalsRowCount ?? 0) > 0,
    style: info ? {
      theme: info.attrs.name ?? null, showFirstColumn: flag(info.attrs.showFirstColumn) ?? false, showLastColumn: flag(info.attrs.showLastColumn) ?? false,
      showRowStripes: flag(info.attrs.showRowStripes) ?? false, showColumnStripes: flag(info.attrs.showColumnStripes) ?? false,
    } : { theme: null },
  });
  table.autoFilter = !!filter;
  table.filterNode = filter;
  columns.forEach((column, i) => { table.columnNodes.set(column, nodes[i] as XmlElement); });
  table.source = { part, node, print: tablePrint(table) };
  return table;
}

/** The table as text, to see whether it changed. */
export const tablePrint = (table: Table): string =>
  JSON.stringify([table.name, table.displayName, table.ref, table.headerRow, table.totalsRow, table.style, table.autoFilter, table.columns, table.filterNode && xmlOf(table.filterNode)]);

/** A line break in a header is spelled out here, unlike in the cell. */
const excelName = (name: string) => name.replace(/[\0-\x1f]|_(?=x[0-9a-f]{4}_)/gi, (ch) => `_x${ch.charCodeAt(0).toString(16).padStart(4, '0')}_`);

export function writeTable(table: Table, id: number): string {
  const { source, columns, style, range } = table;
  const node = source?.node ?? element('table', { xmlns: MAIN_NS });
  const used = new Set(columns.flatMap((column) => table.columnNodes.get(column)?.attrs.id ?? []));
  let next = 1;
  const columnId = (column: TableColumn): string => {
    const known = table.columnNodes.get(column)?.attrs.id;
    if (known !== undefined) return known;
    while (used.has(String(next))) next++;
    used.add(String(next));
    return String(next);
  };
  const columnsXml = columns.map((column) => {
    const before = table.columnNodes.get(column);
    const total = column.totalsRowFunction && column.totalsRowFunction !== 'none' ? column.totalsRowFunction : undefined;
    const keep = (name: string, value: string | undefined) => value === undefined ? '' : tag(name, child(before, name)?.attrs, escapeText(value.replace(/^=/, '')));
    const rest = before?.children.filter((item) => isElement(item) && !['calculatedColumnFormula', 'totalsRowFormula'].includes(localName(item))).map((item) => xmlOf(item as XmlElement)).join('') ?? '';
    return tag('tableColumn', { ...before?.attrs, id: columnId(column), name: excelName(column.name), totalsRowFunction: total, totalsRowLabel: table.totalsRow || before ? column.totalsRowLabel : undefined },
      keep('calculatedColumnFormula', column.formula) + (total === 'custom' ? keep('totalsRowFormula', totalsFormula(table.displayName, column)) : '') + rest);
  }).join('');
  // Buttons only show over a header, and the filter stops above the totals.
  const filtered = encodeRange({ ...range, bottom: range.bottom - (table.totalsRow ? 1 : 0) });
  const filter = table.autoFilter && table.headerRow ? filterXml(table, filtered) : '';
  const inner = filter + (child(node, 'sortState') ? xmlOf(child(node, 'sortState') as XmlElement) : '') + tag('tableColumns', { count: columns.length }, columnsXml)
    + (style.theme === null && !child(node, 'tableStyleInfo') ? '' : tag('tableStyleInfo', {
      name: style.theme ?? undefined, showFirstColumn: style.showFirstColumn ?? false, showLastColumn: style.showLastColumn ?? false, showRowStripes: style.showRowStripes ?? false, showColumnStripes: style.showColumnStripes ?? false,
    })) + (child(node, 'extLst') ? xmlOf(child(node, 'extLst') as XmlElement) : '');
  const { xmlns = MAIN_NS, ...attrs } = node.attrs;
  return XML_HEADER + tag('table', {
    xmlns, ...attrs, id, name: table.name, displayName: table.displayName, ref: table.ref,
    headerRowCount: table.headerRow ? undefined : 0, totalsRowCount: table.totalsRow ? 1 : undefined, totalsRowShown: table.totalsRow ? undefined : attrs.totalsRowShown ?? 0,
  }, inner);
}

function filterXml(table: Table, ref: string): string {
  const { filterNode, columns } = table;
  const criteria = new Map(kids(filterNode, 'filterColumn').map((node) => [Number(node.attrs.colId), node]));
  const inner = columns.map((column, i) => {
    const node = criteria.get(i);
    const hidden = column.filterButton === false;
    if (!node) return hidden ? tag('filterColumn', { colId: i, hiddenButton: true }) : '';
    return xmlOf({ ...node, attrs: { colId: String(i), ...(hidden ? { hiddenButton: '1' } : {}) } });
  }).join('');
  return tag('autoFilter', { ...filterNode?.attrs, ref }, inner);
}
