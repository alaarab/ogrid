// The workbook's style table. Cells hold a number into it, so a sheet with a
// million formatted cells holds each look once. Styles are only ever added:
// the numbers in sheets nobody opened stay right.

import { isDateFormat } from '@alaarab/ogrid-core/number-format';
import { freeze, type Alignment, type Border, type Borders, type BorderStyle, type CellStyle, type ColorValue, type Fill, type FillPattern, type Font, type GradientStop, type Protection } from './types';
import { child, element, flag, isElement, isOn, kids, localName, number, parseXml, tag, xmlOf, XML_HEADER, type XmlElement, type XmlNode } from './xml';

export const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** Number formats every Excel knows by id and no file spells out. */
const BUILT_IN_FORMATS: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00 ;(#,##0.00)', 40: '#,##0.00 ;[Red](#,##0.00)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
};
const BUILT_IN_IDS = new Map(Object.entries(BUILT_IN_FORMATS).map(([id, code]) => [code, Number(id)]));
// Ids 27-36 and 50-58 are East Asian dates whose text depends on the reader's language.
// Money. Excel shows the reader's own currency for these, so a style that gets one of them has it spelled out.
Object.assign(BUILT_IN_FORMATS, {
  5: '"$"#,##0_);("$"#,##0)', 6: '"$"#,##0_);[Red]("$"#,##0)', 7: '"$"#,##0.00_);("$"#,##0.00)', 8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', 44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
});
for (let id = 27; id <= 58; id++) if (id <= 36 || id >= 50) BUILT_IN_FORMATS[id] = id >= 32 && id <= 35 ? 'h:mm:ss' : 'yyyy/m/d';

export const colorXml = (name: string, color: ColorValue | undefined): string => !color ? '' : tag(name, {
  auto: color.auto || (color.argb === undefined && color.theme === undefined && color.indexed === undefined) ? true : undefined,
  indexed: color.indexed, rgb: color.argb, theme: color.theme, tint: color.tint,
});

export function readColor(node: XmlElement | undefined): ColorValue | undefined {
  if (!node) return undefined;
  const { rgb, theme, indexed, tint, auto } = node.attrs;
  const shade = number(tint);
  const extra = shade ? { tint: shade } : {};
  if (rgb !== undefined) return { argb: rgb, ...extra };
  if (theme !== undefined) return { theme: Number(theme), ...extra };
  if (indexed !== undefined) return { indexed: Number(indexed), ...extra };
  return isOn(auto) ? { auto: true } : undefined;
}

const FONT_FLAGS = [['b', 'bold'], ['i', 'italic'], ['strike', 'strike'], ['condense', 'condense'], ['extend', 'extend'], ['outline', 'outline'], ['shadow', 'shadow']] as const;

export function readFont(node: XmlElement): Font {
  const color = readColor(child(node, 'color'));
  const font: { -readonly [K in keyof Font]: Font[K] } = color ? { color } : {};
  for (const item of kids(node)) {
    const { val } = item.attrs;
    const name = localName(item);
    const known = FONT_FLAGS.find(([xml]) => xml === name);
    if (known) font[known[1]] = val === undefined || isOn(val);
    else if (name === 'u') font.underline = val === undefined || val === 'single' ? true : val as Font['underline'];
    else if (name === 'sz') font.size = Number(val);
    else if (name === 'name' || name === 'rFont') font.name = val;
    else if (name === 'family') font.family = Number(val);
    else if (name === 'charset') font.charset = Number(val);
    else if (name === 'scheme') font.scheme = val as Font['scheme'];
    else if (name === 'vertAlign') font.vertAlign = val as Font['vertAlign'];
  }
  return font;
}

/** Contents of a font. Rich text calls the typeface `rFont`. */
export function fontXml(font: Font, face: 'name' | 'rFont' = 'name'): string {
  const value = (name: string, val: string | number | undefined) => val === undefined ? '' : tag(name, { val });
  const flags = FONT_FLAGS.map(([xml, key]) => font[key] === undefined ? '' : font[key] ? tag(xml) : tag(xml, { val: 0 })).join('');
  const { underline } = font;
  const line = underline === undefined ? '' : underline === true || underline === 'single' ? '<u/>' : tag('u', { val: underline || 'none' });
  const typeface = value(face, font.name);
  return `${face === 'rFont' ? typeface : ''}${flags}${line}${value('vertAlign', font.vertAlign)}${value('sz', font.size)}${colorXml('color', font.color)}`
    + `${face === 'name' ? typeface : ''}${value('family', font.family)}${value('charset', font.charset)}${value('scheme', font.scheme)}`;
}

function readFill(node: XmlElement): Fill | undefined {
  const pattern = child(node, 'patternFill');
  if (pattern) {
    const fgColor = readColor(child(pattern, 'fgColor'));
    const bgColor = readColor(child(pattern, 'bgColor'));
    // A conditional format may leave the pattern out and mean solid.
    return { type: 'pattern', pattern: (pattern.attrs.patternType ?? (bgColor || fgColor ? 'solid' : 'none')) as FillPattern, ...(fgColor ? { fgColor } : {}), ...(bgColor ? { bgColor } : {}) };
  }
  const gradient = child(node, 'gradientFill');
  if (!gradient) return undefined;
  const { attrs } = gradient;
  const stops: GradientStop[] = kids(gradient, 'stop').map((stop) => ({ position: Number(stop.attrs.position), color: readColor(child(stop, 'color')) ?? {} }));
  if (attrs.type !== 'path') return { type: 'gradient', gradient: 'angle', degree: number(attrs.degree) ?? 0, stops };
  const [left, top, right, bottom] = [attrs.left, attrs.top, attrs.right, attrs.bottom].map((v) => number(v) ?? 0) as [number, number, number, number];
  return { type: 'gradient', gradient: 'path', center: { left, top, ...(right === left ? {} : { right }), ...(bottom === top ? {} : { bottom }) }, stops };
}

function fillXml(fill: Fill): string {
  if (fill.type === 'pattern') {
    return tag('fill', {}, tag('patternFill', { patternType: fill.pattern }, colorXml('fgColor', fill.fgColor) + colorXml('bgColor', fill.bgColor)));
  }
  const stops = fill.stops.map(({ position, color }) => tag('stop', { position }, colorXml('color', color))).join('');
  if (fill.gradient === 'angle') return tag('fill', {}, tag('gradientFill', { degree: fill.degree || undefined }, stops));
  const { left, top, right = left, bottom = top } = fill.center;
  return tag('fill', {}, tag('gradientFill', { type: 'path', left, right, top, bottom }, stops));
}

const SIDES = ['left', 'right', 'top', 'bottom', 'diagonal', 'vertical', 'horizontal'] as const;

function readBorder(node: XmlElement): Borders {
  const out: Record<string, Border> = {};
  for (const item of kids(node)) {
    const name = localName(item);
    const side = name === 'start' ? 'left' : name === 'end' ? 'right' : name;
    const color = readColor(child(item, 'color'));
    if (!item.attrs.style && !color) continue;
    out[side] = {
      ...(item.attrs.style ? { style: item.attrs.style as BorderStyle } : {}), ...(color ? { color } : {}),
      ...(side === 'diagonal' ? { ...(isOn(node.attrs.diagonalUp) ? { up: true } : {}), ...(isOn(node.attrs.diagonalDown) ? { down: true } : {}) } : {}),
    };
  }
  return out;
}

function borderXml(border: Borders, complete = true): string {
  const inner = SIDES.map((name) => {
    const side = border[name];
    // Plain cells list all five sides, empty ones included.
    if (!side) return complete && name !== 'vertical' && name !== 'horizontal' ? tag(name) : '';
    return tag(name, { style: side.style }, colorXml('color', side.color));
  }).join('');
  return tag('border', { diagonalUp: border.diagonal?.up || undefined, diagonalDown: border.diagonal?.down || undefined }, inner);
}

function readAlignment({ attrs }: XmlElement): Alignment {
  const rotation = number(attrs.textRotation);
  const horizontal = attrs.horizontal === 'general' ? undefined : attrs.horizontal;
  const all = {
    horizontal,
    vertical: attrs.vertical === 'center' ? 'middle' : attrs.vertical,
    wrapText: flag(attrs.wrapText),
    shrinkToFit: flag(attrs.shrinkToFit),
    indent: number(attrs.indent),
    relativeIndent: number(attrs.relativeIndent),
    justifyLastLine: flag(attrs.justifyLastLine),
    readingOrder: attrs.readingOrder === '2' ? 'rtl' : attrs.readingOrder === '1' ? 'ltr' : undefined,
    textRotation: rotation === undefined ? undefined : rotation === 255 ? 'vertical' : rotation > 90 ? 90 - rotation : rotation,
  };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as Alignment;
}

function alignmentXml(a: Alignment): string {
  const angle = a.textRotation;
  const attrs = {
    horizontal: a.horizontal,
    vertical: a.vertical === 'middle' ? 'center' : a.vertical,
    textRotation: angle === 'vertical' ? 255 : angle === undefined ? undefined : angle < 0 ? 90 - Math.max(-90, Math.round(angle)) : Math.min(90, Math.round(angle)),
    wrapText: a.wrapText || undefined,
    indent: a.indent || undefined,
    relativeIndent: a.relativeIndent,
    justifyLastLine: a.justifyLastLine || undefined,
    shrinkToFit: a.shrinkToFit || undefined,
    readingOrder: a.readingOrder === 'rtl' ? 2 : a.readingOrder === 'ltr' ? 1 : undefined,
  };
  return Object.values(attrs).some((value) => value !== undefined) ? tag('alignment', attrs) : '';
}

const readProtection = ({ attrs }: XmlElement): Protection => ({
  ...(attrs.locked === undefined ? {} : { locked: isOn(attrs.locked) }), ...(attrs.hidden === undefined ? {} : { hidden: isOn(attrs.hidden) }),
});
const protectionXml = (p: Protection): string => p.locked === undefined && p.hidden === undefined ? '' : tag('protection', { locked: p.locked, hidden: p.hidden });

/** Entries of one list in styles.xml, and where new ones go. */
class Pool<T> {
  readonly items: T[] = [];
  readonly added: string[] = [];
  private ids: Map<string, number> | undefined;

  constructor(private readonly xml: (item: T) => string) {}

  add(item: T): number {
    if (!this.ids) {
      this.ids = new Map();
      for (let i = this.items.length - 1; i >= 0; i--) this.ids.set(this.xml(this.items[i] as T), i);
    }
    const xml = this.xml(item);
    const known = this.ids.get(xml);
    if (known !== undefined) return known;
    this.ids.set(xml, this.items.length);
    this.added.push(xml);
    return this.items.push(freeze(item)) - 1;
  }
}

interface Format { numFmtId: number; fontId: number; fillId: number; borderId: number; xfId: number; alignment?: Alignment; protection?: Protection; quotePrefix?: boolean; pivotButton?: boolean }

const formatXml = (f: Format): string => tag('xf', {
  numFmtId: f.numFmtId, fontId: f.fontId, fillId: f.fillId, borderId: f.borderId, xfId: f.xfId,
  quotePrefix: f.quotePrefix || undefined, pivotButton: f.pivotButton || undefined,
  applyNumberFormat: f.numFmtId ? true : undefined, applyFont: f.fontId ? true : undefined, applyFill: f.fillId ? true : undefined, applyBorder: f.borderId ? true : undefined,
  applyAlignment: f.alignment ? true : undefined, applyProtection: f.protection ? true : undefined,
}, (f.alignment ? alignmentXml(f.alignment) : '') + (f.protection ? protectionXml(f.protection) : ''));

function readFormat(node: XmlElement): Format {
  const { attrs } = node;
  const alignment = child(node, 'alignment');
  const protection = child(node, 'protection');
  return {
    numFmtId: number(attrs.numFmtId) ?? 0, fontId: number(attrs.fontId) ?? 0, fillId: number(attrs.fillId) ?? 0, borderId: number(attrs.borderId) ?? 0, xfId: number(attrs.xfId) ?? 0,
    ...(alignment ? { alignment: readAlignment(alignment) } : {}), ...(protection ? { protection: readProtection(protection) } : {}),
    ...(isOn(attrs.quotePrefix) ? { quotePrefix: true } : {}), ...(isOn(attrs.pivotButton) ? { pivotButton: true } : {}),
  };
}

export function readDifferential(node: XmlElement): CellStyle {
  const part = <T>(name: string, read: (item: XmlElement) => T): T | undefined => {
    const item = child(node, name);
    return item && read(item);
  };
  const style = {
    font: part('font', readFont), numFmt: child(node, 'numFmt')?.attrs.formatCode, fill: part('fill', readFill),
    alignment: part('alignment', readAlignment), border: part('border', readBorder), protection: part('protection', readProtection),
  };
  return freeze(Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined)) as CellStyle);
}

const DEFAULT_FONT: Font = freeze({ size: 11, color: { theme: 1 }, name: 'Calibri', family: 2, scheme: 'minor' });
const NO_FILL: Fill = freeze({ type: 'pattern', pattern: 'none' });
export const EMPTY_STYLE: CellStyle = freeze({});

/** Order of the lists in styles.xml. */
const LISTS = ['numFmts', 'fonts', 'fills', 'borders', 'cellStyleXfs', 'cellXfs', 'cellStyles', 'dxfs', 'tableStyles', 'colors', 'extLst'];

export class StyleTable {
  private readonly fonts = new Pool<Font>((font) => tag('font', {}, fontXml(font)));
  private readonly fills = new Pool<Fill>(fillXml);
  private readonly borders = new Pool<Borders>((border) => borderXml(border));
  private readonly formats = new Pool<Format>(formatXml);
  private readonly differentials = new Pool<CellStyle>((style) => this.differentialXml(style));
  private readonly numFmts = new Map<number, string>(Object.entries(BUILT_IN_FORMATS).map(([id, code]) => [Number(id), code]));
  private readonly numFmtIds = new Map(BUILT_IN_IDS);
  private readonly addedNumFmts: string[] = [];
  /** Named styles by the id cells refer to them with. */
  private readonly names = new Map<number, string>();
  /** Public styles by number, built when first asked for. */
  private readonly styles: Array<CellStyle | undefined> = [EMPTY_STYLE];
  private readonly dates: Array<boolean | undefined> = [];
  private readonly known = new WeakMap<object, number>();
  private readonly source: XmlElement | undefined;
  /** The file's replacement for Excel's 64 legacy colors, when it has one. */
  readonly indexedColors: string[] | undefined;

  constructor(private readonly original?: string) {
    this.known.set(EMPTY_STYLE, 0);
    if (!original) {
      this.fonts.items.push(DEFAULT_FONT);
      this.fills.items.push(NO_FILL, { type: 'pattern', pattern: 'gray125' });
      this.borders.items.push({});
      this.formats.items.push({ numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, xfId: 0 });
      return;
    }
    const root = this.source = parseXml(original);
    const list = (name: string, item: string) => kids(child(root, name), item);
    for (const { attrs } of list('numFmts', 'numFmt')) {
      const id = Number(attrs.numFmtId);
      const code = attrs.formatCode ?? 'General';
      this.numFmts.set(id, code);
      if (!this.numFmtIds.has(code)) this.numFmtIds.set(code, id);
    }
    for (const node of list('fonts', 'font')) this.fonts.items.push(freeze(readFont(node)));
    for (const node of list('fills', 'fill')) this.fills.items.push(freeze(readFill(node) ?? NO_FILL));
    for (const node of list('borders', 'border')) this.borders.items.push(freeze(readBorder(node)));
    for (const node of list('cellXfs', 'xf')) this.formats.items.push(readFormat(node));
    for (const node of list('dxfs', 'dxf')) this.differentials.items.push(readDifferential(node));
    for (const { attrs } of list('cellStyles', 'cellStyle')) {
      if (attrs.name && attrs.xfId !== undefined && attrs.xfId !== '0' && !this.names.has(Number(attrs.xfId))) this.names.set(Number(attrs.xfId), attrs.name);
    }
    if (!this.formats.items.length) this.formats.add({ numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, xfId: 0 });
    const palette = kids(child(child(root, 'colors'), 'indexedColors'), 'rgbColor');
    if (palette.length) this.indexedColors = palette.map((node) => `#${(node.attrs.rgb ?? '').slice(-6).toUpperCase()}`);
  }

  /** The workbook's own default font: what a cell without a style is shown in. */
  get defaultFont(): Font {
    return this.fonts.items[this.formats.items[0]?.fontId ?? 0] ?? DEFAULT_FONT;
  }

  /** Typefaces cells use, or used. */
  get fontNames(): string[] {
    return [...new Set(this.fonts.items.flatMap(({ name }) => name ? [name] : []))];
  }

  get(id: number): CellStyle {
    const built = this.styles[id];
    if (built) return built;
    const format = this.formats.items[id];
    if (!format) return EMPTY_STYLE;
    const { numFmtId, alignment, protection } = format;
    const [font, fill, border] = [this.fonts.items[format.fontId], this.fills.items[format.fillId], this.borders.items[format.borderId]];
    const namedStyle = this.names.get(format.xfId);
    const style: CellStyle = freeze({
      ...(numFmtId ? { numFmt: this.numFmts.get(numFmtId) ?? 'General' } : {}),
      ...(font ? { font } : {}),
      ...(border && Object.keys(border).length ? { border } : {}),
      ...(fill && !(fill.type === 'pattern' && fill.pattern === 'none') ? { fill } : {}),
      ...(alignment && Object.keys(alignment).length ? { alignment } : {}),
      ...(protection && Object.keys(protection).length ? { protection } : {}),
      ...(namedStyle ? { namedStyle } : {}),
      ...(format.quotePrefix ? { quotePrefix: true } : {}),
    });
    this.styles[id] = style;
    this.known.set(style, id);
    return style;
  }

  /** Whether numbers in this style are dates. */
  isDate(id: number): boolean {
    return this.dates[id] ??= isDateFormat(this.numFmts.get(this.formats.items[id]?.numFmtId ?? 0));
  }

  /** The number for a style, adding it when it is new. */
  add(style: CellStyle | undefined): number {
    if (!style) return 0;
    const known = this.known.get(style);
    if (known !== undefined) return known;
    const { numFmt, font, fill, border, alignment, protection, namedStyle, quotePrefix } = style;
    const used = (value: object | undefined) => value && Object.values(value).some((v) => v !== undefined);
    const xfId = namedStyle ? [...this.names].find(([, name]) => name === namedStyle)?.[0] ?? 0 : 0;
    const id = this.formats.add({
      numFmtId: this.numFmtId(numFmt),
      // A font that only says "bold" is bold in the workbook's own typeface and size.
      fontId: used(font) ? this.fonts.add({ ...this.baseFor(font as Font), ...withoutUndefined(font as Font) }) : this.formats.items[0]?.fontId ?? 0,
      fillId: this.fills.add(fill ?? NO_FILL),
      borderId: this.borders.add(border ?? {}),
      xfId,
      ...(used(alignment) ? { alignment } : {}), ...(used(protection) ? { protection } : {}), ...(quotePrefix ? { quotePrefix } : {}),
    });
    this.styles[id] ??= freeze(style);
    this.known.set(style, id);
    return id;
  }

  /** What a font takes from the workbook's own. Its family and theme slot are about its typeface: with them, Excel would show that one. */
  private baseFor({ name }: Font): Font {
    const { defaultFont } = this;
    if (name === undefined || name === defaultFont.name) return defaultFont;
    const { family: _family, charset: _charset, scheme: _scheme, ...rest } = defaultFont;
    return rest;
  }

  private numFmtId(code: string | undefined): number {
    if (!code || code === 'General') return 0;
    const known = this.numFmtIds.get(code);
    if (known !== undefined) return known;
    let id = 164;
    while (this.numFmts.has(id)) id++;
    this.numFmts.set(id, code);
    this.numFmtIds.set(code, id);
    this.addedNumFmts.push(tag('numFmt', { numFmtId: id, formatCode: code }));
    return id;
  }

  differential(id: number): CellStyle | undefined {
    return this.differentials.items[id];
  }
  addDifferential(style: CellStyle): number {
    // A style read from the file goes back to its own entry, details this package doesn't model included.
    const own = this.differentials.items.indexOf(style);
    return own >= 0 ? own : this.differentials.add(style);
  }

  differentialXml({ font, numFmt, fill, alignment, border, protection }: CellStyle, name = 'dxf'): string {
    // A differential number format carries its own code; ids below 164 are Excel's.
    return tag(name, {}, `${font ? tag('font', {}, fontXml(font)) : ''}${numFmt ? tag('numFmt', { numFmtId: this.numFmtIds.get(numFmt) ?? 164, formatCode: numFmt }) : ''}`
      + `${fill ? fillXml(fill) : ''}${alignment ? alignmentXml(alignment) : ''}${border ? borderXml(border, false) : ''}${protection ? protectionXml(protection) : ''}`);
  }

  /** Whether anything was added to what the file had. */
  get changed(): boolean {
    return !this.original || [this.fonts, this.fills, this.borders, this.formats, this.differentials].some((pool) => pool.added.length > 0) || this.addedNumFmts.length > 0;
  }

  toXml(): string {
    if (!this.changed && this.original) return this.original;
    const root: XmlElement = this.source ? { ...this.source, children: [...this.source.children] } : element('styleSheet', { xmlns: MAIN_NS }, freshLists());
    const own = root.name.includes(':') ? root.attrs[`xmlns:${root.name.split(':')[0]}`] : undefined;
    if (own && !root.attrs.xmlns) root.attrs = { ...root.attrs, xmlns: own };
    const append = (name: string, added: string[]) => {
      if (!added.length) return;
      const at = root.children.findIndex((node) => isElement(node) && localName(node) === name);
      const list = at < 0 ? element(name) : root.children[at] as XmlElement;
      const children: XmlNode[] = [...list.children, { raw: added.join('') }];
      const next = { ...list, attrs: { ...list.attrs, count: String(kids(list).length + added.length) }, children };
      if (at >= 0) { root.children[at] = next; return; }
      const after = LISTS.indexOf(name);
      const place = root.children.findIndex((node) => isElement(node) && LISTS.indexOf(localName(node)) > after);
      root.children.splice(place < 0 ? root.children.length : place, 0, next);
    };
    append('numFmts', this.addedNumFmts);
    append('fonts', this.fonts.added);
    append('fills', this.fills.added);
    append('borders', this.borders.added);
    append('cellXfs', this.formats.added);
    append('dxfs', this.differentials.added);
    return XML_HEADER + xmlOf(root);
  }
}

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** The lists of a workbook made from nothing. */
function freshLists(): XmlNode[] {
  const raw = (name: string, count: number, inner: string) => parseXml(tag(name, { count }, inner));
  const plain = '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>';
  return [
    raw('fonts', 1, tag('font', {}, fontXml(DEFAULT_FONT))),
    raw('fills', 2, '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'),
    raw('borders', 1, borderXml({})),
    raw('cellStyleXfs', 1, plain),
    raw('cellXfs', 1, '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'),
    raw('cellStyles', 1, '<cellStyle name="Normal" xfId="0" builtinId="0"/>'),
    raw('dxfs', 0, ''),
    parseXml('<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>'),
  ];
}
