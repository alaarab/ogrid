// Cell notes. The text lives in one part and the yellow box, in the old VML
// drawing language, in another. That second part can hold form controls too,
// so only the boxes that belong to notes are touched.

import { decodeAddress, encodeAddress } from './address';
import type { SheetContent } from './sheetContent';
import { fontXml, MAIN_NS, readFont } from './styles';
import type { CellNote, RichTextRun } from './types';
import { columnPixels, rowPixels } from './units';
import { child, decodeExcelText, descendants, escapeExcelText, kids, parseXml, tag, textOf, xmlOf, XML_HEADER, type XmlElement } from './xml';

/** Runs of a formatted text: `<r><rPr/><t/></r>`, or a bare `<t>`. */
export function readRuns(node: XmlElement): RichTextRun[] {
  const runs = kids(node).filter((item) => /(^|:)(r|t)$/.test(item.name));
  return runs.map((run) => {
    const properties = child(run, 'rPr');
    const text = decodeExcelText(textOf(/(^|:)t$/.test(run.name) ? run : child(run, 't')));
    return properties ? { font: readFont(properties), text } : { text };
  });
}
export const textXml = (text: string): string => tag('t', /^\s|\s$|\n/.test(text) ? { 'xml:space': 'preserve' } : {}, escapeExcelText(text));
export const runsXml = (runs: readonly RichTextRun[]): string =>
  runs.map(({ text, font }) => tag('r', {}, (font ? tag('rPr', {}, fontXml(font, 'rFont')) : '') + textXml(text))).join('');

const styleValue = (style: string | undefined, name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style ?? '')?.[1]?.trim();
const points = (style: string | undefined, name: string) => {
  const value = styleValue(style, name);
  return value?.endsWith('pt') ? Number.parseFloat(value) : undefined;
};
const POSITIONS = ['twoCells', 'oneCells', 'absolute'] as const;

/** Boxes of the sheet's notes, by address. Old Excel wrote VML that isn't always valid XML; then there are none. */
function readBoxes(vml: string | undefined): Map<string, XmlElement> {
  const out = new Map<string, XmlElement>();
  if (!vml) return out;
  let root: XmlElement;
  try { root = parseXml(vml); } catch { return out; }
  for (const shape of descendants(root, 'shape')) {
    const data = child(shape, 'ClientData');
    if (data?.attrs.ObjectType === 'Note') out.set(encodeAddress(Number(textOf(child(data, 'Row'))) + 1, Number(textOf(child(data, 'Column'))) + 1), shape);
  }
  return out;
}

/** Read notes into the sheet, and keep each one's box for saving. */
export function readNotes(xml: string, vml: string | undefined, content: SheetContent): Map<CellNote, XmlElement> {
  const root = parseXml(xml);
  const authors = kids(child(root, 'authors'), 'author').map((node) => decodeExcelText(textOf(node)));
  const boxes = readBoxes(vml);
  const kept = new Map<CellNote, XmlElement>();
  for (const node of kids(child(root, 'commentList'), 'comment')) {
    const { ref = '', authorId } = node.attrs;
    const { row, col } = decodeAddress(ref);
    const box = boxes.get(ref);
    const text = child(node, 'text');
    const note: CellNote = { texts: text ? readRuns(text) : [], ...(authorId !== undefined && authors[Number(authorId)] ? { author: authors[Number(authorId)] as string } : {}) };
    if (box) Object.assign(note, readBox(box));
    if (box) kept.set(note, box);
    content.notes.cells.set(content.row(row).getCell(col), note);
  }
  return kept;
}

function readBox(shape: XmlElement): Partial<CellNote> {
  const data = child(shape, 'ClientData');
  const { style } = shape.attrs;
  const inset = child(shape, 'textbox')?.attrs.inset?.split(',').map((part) => Math.round(Number.parseFloat(part) * (part.trim().endsWith('mm') ? 10 : 100)) / 100);
  const insetmode = shape.attrs['o:insetmode'];
  // The markers are there without a value, and mean "doesn't move" and "doesn't resize".
  const fixed = ['MoveWithCells', 'SizeWithCells'].filter((name) => { const node = child(data, name); return node && textOf(node).trim() !== 'False'; }).length;
  const [locked, lockText] = [textOf(child(data, 'Locked')).trim(), textOf(child(data, 'LockText')).trim()];
  const [width, height] = [points(style, 'width'), points(style, 'height')];
  return {
    ...(insetmode || inset ? { margins: { ...(insetmode ? { insetmode: insetmode as 'auto' } : {}), ...(inset && !inset.some(Number.isNaN) ? { inset } : {}) } } : {}),
    ...(locked || lockText ? { protection: { ...(locked ? { locked: locked as 'True' } : {}), ...(lockText ? { lockText: lockText as 'True' } : {}) } } : {}),
    editAs: POSITIONS[fixed],
    ...(styleValue(style, 'visibility') === 'visible' || child(data, 'Visible') ? { visible: true } : {}),
    ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }),
  };
}

export function writeNotes(content: SheetContent): string {
  const authors: string[] = [];
  const list = ordered(content).map(([cell, note]) => {
    const author = note.author ?? '';
    if (!authors.includes(author)) authors.push(author);
    return tag('comment', { ref: cell.address, authorId: authors.indexOf(author) }, tag('text', {}, runsXml(note.texts)));
  }).join('');
  return XML_HEADER + tag('comments', { xmlns: MAIN_NS }, tag('authors', {}, authors.map((author) => author ? `<author>${escapeExcelText(author)}</author>` : '<author/>').join('')) + tag('commentList', {}, list));
}

const ordered = ({ notes }: SheetContent) => [...notes.cells].sort(([a], [b]) => a.row - b.row || a.col - b.col);

const VML_ROOT = {
  'xmlns:v': 'urn:schemas-microsoft-com:vml', 'xmlns:o': 'urn:schemas-microsoft-com:office:office', 'xmlns:x': 'urn:schemas-microsoft-com:office:excel',
};
const NOTE_SHAPE = '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>';

/** The boxes. Shapes of `vml` that aren't notes stay as they are. */
export function writeNoteBoxes(content: SheetContent, vml: string | undefined, boxes: ReadonlyMap<CellNote, XmlElement> | undefined): string {
  const sheet = content.worksheet.id;
  let others = '';
  if (vml) {
    try {
      others = kids(parseXml(vml)).filter((node) => child(node, 'ClientData')?.attrs.ObjectType !== 'Note' && node.attrs.id !== '_x0000_t202').map(xmlOf).join('');
    } catch { /* Only notes can be read from it. */ }
  }
  const layout = others.includes('shapelayout') ? '' : `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${sheet}"/></o:shapelayout>`;
  const shapes = ordered(content).map(([cell, note], i) => boxXml(note, cell.row, cell.col, `_x0000_s${sheet * 1024 + i + 1}`, content, boxes?.get(note))).join('');
  return tag('xml', VML_ROOT, layout + others + NOTE_SHAPE + shapes);
}

function boxXml(note: CellNote, row: number, col: number, id: string, content: SheetContent, before: XmlElement | undefined): string {
  const { margins, protection, editAs = 'absolute', visible } = note;
  const old = child(before, 'ClientData');
  const numbers = textOf(child(old, 'Anchor')).split(',').map(Number);
  const [oldRow, oldCol] = [Number(textOf(child(old, 'Row'))), Number(textOf(child(old, 'Column')))];
  // [left column, offset, top row, offset, right column, offset, bottom row, offset], offsets in pixels.
  let anchor = [col, 15, Math.max(row - 2, 0), 10, col + 2, 15, Math.max(row - 2, 0) + 4, 4];
  if (numbers.length === 8 && !numbers.some(Number.isNaN)) {
    const [down, right] = [row - 1 - oldRow, col - 1 - oldCol];
    anchor = numbers.map((n, i) => i % 4 === 0 ? Math.max(0, n + right) : i % 4 === 2 ? Math.max(0, n + down) : n);
  }
  const drawn = before ? { width: points(before.attrs.style, 'width'), height: points(before.attrs.style, 'height') } : {};
  if (note.width !== undefined && note.width !== drawn.width) [anchor[4], anchor[5]] = reach(anchor[0] as number, (anchor[1] as number) + note.width * 4 / 3, (i) => columnPixels(content, i));
  if (note.height !== undefined && note.height !== drawn.height) [anchor[6], anchor[7]] = reach(anchor[2] as number, (anchor[3] as number) + note.height * 4 / 3, (i) => rowPixels(content, i));
  const inset = margins?.inset?.map((cm) => `${Math.round(cm * 1000) / 100}mm`).join(',');
  const fixed = POSITIONS.indexOf(editAs);
  const data = tag('x:ClientData', { ObjectType: 'Note' }, `${fixed >= 1 ? '<x:MoveWithCells/>' : ''}${fixed >= 2 ? '<x:SizeWithCells/>' : ''}<x:Anchor>${anchor.join(', ')}</x:Anchor>`
    + `<x:Locked>${protection?.locked ?? 'True'}</x:Locked><x:AutoFill>False</x:AutoFill><x:LockText>${protection?.lockText ?? 'True'}</x:LockText><x:Row>${row - 1}</x:Row><x:Column>${col - 1}</x:Column>${visible ? '<x:Visible/>' : ''}`);
  const style = `position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:${note.width ?? 108}pt;height:${note.height ?? 59.25}pt;z-index:1;visibility:${visible ? 'visible' : 'hidden'}`;
  const look = before ? kids(before).filter((node) => !/(ClientData|textbox)$/.test(node.name)).map(xmlOf).join('')
    : '<v:fill color2="infoBackground [80]"/><v:shadow color="none [81]" obscured="t"/><v:path o:connecttype="none"/>';
  return tag('v:shape', {
    id, type: '#_x0000_t202', style, fillcolor: before?.attrs.fillcolor ?? 'infoBackground [80]', strokecolor: before?.attrs.strokecolor, 'o:insetmode': margins?.insetmode ?? (inset ? 'custom' : 'auto'),
  }, `${look}${tag('v:textbox', { style: 'mso-direction-alt:auto', inset })}${data}`);
}

/** The cell and offset that lie `pixels` past the start of `from`. */
function reach(from: number, pixels: number, sizeOf: (index: number) => number): [number, number] {
  let index = from;
  while (pixels > sizeOf(index)) pixels -= sizeOf(index++);
  return [index, Math.round(pixels)];
}
