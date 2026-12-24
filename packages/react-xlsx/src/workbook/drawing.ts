// Pictures, charts and shapes placed on a sheet. Pictures can be added and
// moved; everything else is carried along as the file has it.

import type { Axis } from './references';
import { moveIndex } from './references';
import type { SheetContent } from './sheetContent';
import type { ImageAnchor, ImageRange } from './types';
import { columnPixels, EMUS_PER_PIXEL, rowPixels } from './units';
import { attrOf, child, descendants, isElement, kids, localName, parseXml, relIdOf, tag, textOf, xmlOf, XML_HEADER, type XmlElement } from './xml';

export const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
export const DRAWING_MAIN_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface DrawingItem {
  /** Set for pictures. */
  imageId?: number;
  range: ImageRange;
  /** Set for charts. */
  chart?: { title: string };
  /** The item as the file has it, and what it said then. */
  node?: XmlElement;
  was?: { place: string; detail: string };
}
export interface Drawing {
  items: DrawingItem[];
  /** The part the items came from, and how many it had. */
  part?: string;
  count?: number;
  attrs?: Record<string, string>;
}

/** A chart as the file places it. The chart itself is kept but not modeled. */
export interface WorksheetChart { title: string; range: ImageRange }

const placeOf = ({ tl, br, ext, editAs }: ImageRange) => JSON.stringify([tl, br, ext, editAs]);
const detailOf = ({ hyperlinks, name, description }: ImageRange) => JSON.stringify([hyperlinks, name, description]);

interface DrawingLinks {
  /** Workbook image id for a relationship of the drawing. */
  image(relId: string): number | undefined;
  target(relId: string): string | undefined;
  /** XML of a part the drawing points to. */
  part(relId: string): string | undefined;
}

export function readDrawing(xml: string, content: SheetContent, links: DrawingLinks): Pick<Drawing, 'items' | 'count' | 'attrs'> {
  const root = parseXml(xml);
  const items = kids(root).map((node): DrawingItem => {
    const anchor = localName(node) === 'AlternateContent' ? kids(child(node, 'Choice'))[0] ?? node : node;
    const range = readRange(anchor, content);
    const picture = child(anchor, 'pic');
    const blip = descendants(child(picture, 'blipFill'), 'blip')[0];
    const embed = blip && attrOf(blip, 'embed');
    const imageId = embed === undefined ? undefined : links.image(embed);
    if (picture && imageId !== undefined) {
      const named = descendants(picture, 'cNvPr')[0];
      const click = child(named, 'hlinkClick');
      const target = links.target(relIdOf(click) ?? '');
      const { name, descr } = named?.attrs ?? {};
      Object.assign(range, {
        ...(target ? { hyperlinks: { hyperlink: target, ...(click?.attrs.tooltip ? { tooltip: click.attrs.tooltip } : {}) } } : {}),
        ...(name ? { name } : {}), ...(descr ? { description: descr } : {}),
      });
      return { imageId, range, node, was: { place: placeOf(range), detail: detailOf(range) } };
    }
    const chart = relIdOf(descendants(anchor, 'chart')[0]);
    return { range, node, was: { place: placeOf(range), detail: detailOf(range) }, ...(chart ? { chart: { title: chartTitle(links.part(chart)) } } : {}) };
  });
  return { items, count: items.length, attrs: root.attrs };
}

function chartTitle(xml: string | undefined): string {
  if (!xml) return 'Untitled chart';
  const title = descendants(parseXml(xml), 'title')[0];
  return (descendants(title, 't').map(textOf).join('') || descendants(title, 'v').map(textOf).join('')) || 'Untitled chart';
}

function readRange(anchor: XmlElement, content: SheetContent): ImageRange {
  const point = (name: string): ImageAnchor | undefined => {
    const node = child(anchor, name);
    if (!node) return undefined;
    const value = (key: string) => Number(textOf(child(node, key))) || 0;
    const [col, row] = [value('col'), value('row')];
    // Excel stops at the cell's edge when the offset goes past it, as in a column hidden later.
    return {
      col: col + Math.min(1, value('colOff') / EMUS_PER_PIXEL / columnPixels(content, col)),
      row: row + Math.min(1, value('rowOff') / EMUS_PER_PIXEL / rowPixels(content, row)),
    };
  };
  const size = child(anchor, 'ext');
  const pos = child(anchor, 'pos');
  const br = point('to');
  return {
    tl: point('from') ?? pointAt(content, Number(pos?.attrs.x) / EMUS_PER_PIXEL || 0, Number(pos?.attrs.y) / EMUS_PER_PIXEL || 0),
    ...(br ? { br } : {}),
    ...(size ? { ext: { width: Number(size.attrs.cx) / EMUS_PER_PIXEL, height: Number(size.attrs.cy) / EMUS_PER_PIXEL } } : {}),
    editAs: pos ? 'absolute' : br ? (anchor.attrs.editAs ?? 'twoCell') as ImageRange['editAs'] : 'oneCell',
  };
}

/** The cell under a point given in pixels from the sheet's corner. */
function pointAt(content: SheetContent, x: number, y: number): ImageAnchor {
  const walk = (left: number, sizeOf: (index: number) => number, max: number) => {
    let index = 0;
    while (index < max && left >= sizeOf(index)) left -= sizeOf(index++);
    return index + left / sizeOf(index);
  };
  return { col: walk(x, (i) => columnPixels(content, i), 16383), row: walk(y, (i) => rowPixels(content, i), 1048575) };
}

function pointXml(name: string, at: ImageAnchor, content: SheetContent): string {
  const [col, row] = [Math.max(0, Math.floor(at.col)), Math.max(0, Math.floor(at.row))];
  const colOff = Math.round((Math.max(0, at.col) - col) * columnPixels(content, col) * EMUS_PER_PIXEL);
  const rowOff = Math.round((Math.max(0, at.row) - row) * rowPixels(content, row) * EMUS_PER_PIXEL);
  return `<xdr:${name}><xdr:col>${col}</xdr:col><xdr:colOff>${colOff}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${rowOff}</xdr:rowOff></xdr:${name}>`;
}
const sizeXml = ({ width, height }: { width: number; height: number }) => tag('xdr:ext', { cx: Math.round(width * EMUS_PER_PIXEL), cy: Math.round(height * EMUS_PER_PIXEL) });

export interface DrawingWriter {
  /** Relationship ids, in the drawing's own list. */
  imageRel(imageId: number): string;
  linkRel(target: string): string;
}

export const drawingChanged = ({ part, count, items }: Drawing): boolean =>
  !part || items.length !== count || items.some(({ node, was, range }) => !node || was?.place !== placeOf(range) || was.detail !== detailOf(range));

export function writeDrawing({ items, attrs }: Drawing, content: SheetContent, writer: DrawingWriter): string {
  let id = Math.max(0, ...items.flatMap(({ node }) => descendants(node, 'cNvPr').map((named) => Number(named.attrs.id) || 0)));
  const inner = items.map(({ node, range, was, imageId }) => {
    // Only a picture's own details need new markup; anything can move.
    if (node && (imageId === undefined || was?.detail === detailOf(range))) return xmlOf(was?.place === placeOf(range) ? node : replaced(node, range, content));
    return imageId === undefined ? '' : imageXml(range, imageId, ++id, content, writer);
  }).join('');
  return XML_HEADER + tag('xdr:wsDr', { ...attrs, 'xmlns:xdr': DRAWING_NS, 'xmlns:a': attrs?.['xmlns:a'] ?? DRAWING_MAIN_NS }, inner);
}

/** The file's own markup for an item, put somewhere else. */
function replaced(node: XmlElement, range: ImageRange, content: SheetContent): XmlElement {
  if (localName(node) === 'AlternateContent') {
    return { ...node, children: node.children.map((branch) => !isElement(branch) ? branch
      : { ...branch, children: branch.children.map((inner) => isElement(inner) && child(inner, 'from') ? replaced(inner, range, content) : inner) }) };
  }
  const swap: Record<string, string | undefined> = {
    from: pointXml('from', range.tl, content),
    to: range.br && pointXml('to', range.br, content),
    ext: range.ext && sizeXml(range.ext),
  };
  return {
    ...node,
    attrs: { ...node.attrs, ...(range.br && range.editAs ? { editAs: range.editAs } : {}), 'xmlns:xdr': DRAWING_NS },
    children: node.children.map((part) => {
      const xml = isElement(part) ? swap[localName(part)] : undefined;
      return xml ? { raw: xml } : part;
    }),
  };
}

function imageXml(range: ImageRange, imageId: number, id: number, content: SheetContent, writer: DrawingWriter): string {
  const { hyperlinks } = range;
  const click = hyperlinks ? tag('a:hlinkClick', { 'xmlns:r': REL_NS, 'r:id': writer.linkRel(hyperlinks.hyperlink), tooltip: hyperlinks.tooltip }) : '';
  const picture = tag('xdr:pic', {}, tag('xdr:nvPicPr', {}, tag('xdr:cNvPr', { id, name: range.name ?? `Picture ${id}`, descr: range.description }, click)
      + '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>')
    + tag('xdr:blipFill', {}, tag('a:blip', { 'xmlns:r': REL_NS, 'r:embed': writer.imageRel(imageId), cstate: 'print' }) + '<a:stretch><a:fillRect/></a:stretch>')
    + '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>') + '<xdr:clientData/>';
  if (range.br) return tag('xdr:twoCellAnchor', { editAs: range.editAs ?? 'oneCell' }, pointXml('from', range.tl, content) + pointXml('to', range.br, content) + picture);
  return tag('xdr:oneCellAnchor', {}, pointXml('from', range.tl, content) + sizeXml(range.ext ?? { width: 100, height: 100 }) + picture);
}

/** Items follow the cells they sit on when rows or columns come and go. */
export function shiftDrawing(drawing: Drawing, axis: Axis, at: number, count: number): void {
  drawing.items = drawing.items.flatMap((item) => {
    const { tl, br, editAs } = item.range;
    if (editAs === 'absolute') return [item];
    const move = (point: ImageAnchor): ImageAnchor | undefined => {
      const index = Math.floor(point[axis]);
      const next = moveIndex(index + 1, at, count);
      return next === undefined ? undefined : { ...point, [axis]: next - 1 + (point[axis] - index) };
    };
    const edge = (point: ImageAnchor) => ({ ...point, [axis]: at - 1 });
    const from = move(tl);
    // `to` at the very start of a cell belongs to the cell before it.
    const to = br && move(br);
    if (br && !from && !to) return [];
    if (!br && !from) return [{ ...item, range: { ...item.range, tl: edge(tl) } }];
    // An item that doesn't grow with its cells keeps its size.
    const size = br ? br[axis] - tl[axis] : 0;
    const start = from ?? edge(tl);
    const end = !br ? undefined : editAs === 'oneCell' ? { ...br, [axis]: start[axis] + size } : to ?? edge(br);
    return [{ ...item, range: { ...item.range, tl: start, ...(end ? { br: end } : {}) } }];
  });
}
