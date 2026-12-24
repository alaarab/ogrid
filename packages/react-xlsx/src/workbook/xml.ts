// XML reading and writing for Office files. The reader is a small pull
// scanner over a complete string: no callbacks, no copies until text or
// attributes are asked for, and the source of any element can be cut out
// unchanged. That last part is what lets a saved file keep the parts this
// package doesn't model.

export interface XmlElement {
  /** Name as written, prefix included. */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
/** Markup copied to the output as it is. */
export interface XmlRaw { raw: string }
export type XmlNode = XmlElement | XmlRaw | string;

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (match, hex?: string, dec?: string, name?: string) => {
    if (name) return NAMED[name] ?? match;
    const code = hex ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

/** Line breaks reach a program as \n, whatever the file used. */
function normalizeBreaks(text: string): string {
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;
}

const TEXT_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const ATTRIBUTE_ESCAPES: Record<string, string> = { ...TEXT_ESCAPES, '"': '&quot;', '\n': '&#10;', '\r': '&#13;', '\t': '&#9;' };
/** Characters XML 1.0 cannot hold in any form. */
const FORBIDDEN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g;

export function escapeText(text: string): string {
  return /[&<>]/.test(text) ? text.replace(/[&<>]/g, (ch) => TEXT_ESCAPES[ch] as string) : text;
}
export function escapeAttribute(text: string): string {
  return text.replace(FORBIDDEN, '').replace(/[&<>"\n\r\t]/g, (ch) => ATTRIBUTE_ESCAPES[ch] as string);
}

/** Excel's own escape for characters XML can't carry: `_x0007_`. */
export function decodeExcelText(text: string): string {
  return text.includes('_x') ? text.replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))) : text;
}
const NEEDS_EXCEL_ESCAPE = /[\0-\x08\x0b-\x1f\ufffe\uffff]|_(?=x[0-9a-f]{4}_)/gi;
/** Text of a cell, note or header, ready to sit inside an element. */
export function escapeExcelText(text: string): string {
  return escapeText(text.replace(NEEDS_EXCEL_ESCAPE, (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`));
}

type AttributeValue = string | number | boolean | undefined | null;

/** One element as text. Attributes without a value are left out; `inner` is markup, not text. */
export function tag(name: string, attrs?: Record<string, AttributeValue>, inner?: string): string {
  let out = `<${name}`;
  for (const key in attrs) {
    const value = attrs[key];
    if (value === undefined || value === null) continue;
    out += ` ${key}="${typeof value === 'string' ? escapeAttribute(value) : typeof value === 'boolean' ? (value ? '1' : '0') : value}"`;
  }
  return inner === undefined || inner === '' ? `${out}/>` : `${out}>${inner}</${name}>`;
}

export function localName(node: XmlElement | string): string {
  const name = typeof node === 'string' ? node : node.name;
  const at = name.indexOf(':');
  return at < 0 ? name : name.slice(at + 1);
}

export const END = 0;
export const OPEN = 1;
export const CLOSE = 2;
export const TEXT = 3;
export type Token = typeof END | typeof OPEN | typeof CLOSE | typeof TEXT;

const LT = 60;
const GT = 62;
const QUOTE = 34;
const APOSTROPHE = 39;
const isSpace = (code: number) => code === 32 || code === 10 || code === 13 || code === 9;

export class XmlScanner {
  /** Name of the last opened or closed element, prefix included. */
  name = '';
  /** Decoded text of the last TEXT token. */
  text = '';
  selfClosing = false;
  /** Where the last token starts. */
  start = 0;
  private attrsFrom = 0;
  private attrsTo = 0;

  constructor(readonly xml: string, public pos = 0) {}

  get local(): string {
    return localName(this.name);
  }

  next(): Token {
    const { xml } = this;
    for (;;) {
      const at = this.pos;
      if (at >= xml.length) return END;
      this.start = at;
      if (xml.charCodeAt(at) !== LT) {
        const end = xml.indexOf('<', at);
        this.pos = end < 0 ? xml.length : end;
        this.text = decodeXml(normalizeBreaks(xml.slice(at, this.pos)));
        return TEXT;
      }
      const kind = xml.charCodeAt(at + 1);
      if (kind === 47) {
        const end = this.find('>', at);
        this.name = xml.slice(at + 2, end).trim();
        this.pos = end + 1;
        return CLOSE;
      }
      if (kind === 63) {
        this.pos = this.find('?>', at) + 2;
        continue;
      }
      if (kind === 33) {
        if (xml.startsWith('<!--', at)) { this.pos = this.find('-->', at) + 3; continue; }
        if (xml.startsWith('<![CDATA[', at)) {
          const end = this.find(']]>', at);
          this.text = normalizeBreaks(xml.slice(at + 9, end));
          this.pos = end + 3;
          return TEXT;
        }
        throw new Error('Office files must not contain a DOCTYPE');
      }
      this.openTag(at);
      return OPEN;
    }
  }

  private find(what: string, from: number): number {
    const at = this.xml.indexOf(what, from);
    if (at < 0) throw new Error('Unexpected end of XML');
    return at;
  }

  private openTag(at: number): void {
    const { xml } = this;
    let i = at + 1;
    let code = xml.charCodeAt(i);
    while (i < xml.length && code !== GT && code !== 47 && !isSpace(code)) code = xml.charCodeAt(++i);
    this.name = xml.slice(at + 1, i);
    this.attrsFrom = i;
    // An attribute value may hold a bare ">".
    let quote = 0;
    for (; i < xml.length; i++) {
      code = xml.charCodeAt(i);
      if (quote) { if (code === quote) quote = 0; }
      else if (code === QUOTE || code === APOSTROPHE) quote = code;
      else if (code === GT) break;
    }
    if (i >= xml.length || !this.name) throw new Error('Unexpected end of XML');
    this.selfClosing = xml.charCodeAt(i - 1) === 47;
    this.attrsTo = this.selfClosing ? i - 1 : i;
    this.pos = i + 1;
  }

  /** Attributes of the element just opened, by name as written. */
  attrs(): Record<string, string> {
    return readAttributes(this.xml, this.attrsFrom, this.attrsTo);
  }

  /** Move past the element just opened and return its complete source. */
  skip(): string {
    const from = this.start;
    if (!this.selfClosing) {
      for (let depth = 1; depth > 0;) {
        const token = this.next();
        if (token === END) throw new Error('Unexpected end of XML');
        if (token === OPEN && !this.selfClosing) depth++;
        else if (token === CLOSE) depth--;
      }
    }
    return this.xml.slice(from, this.pos);
  }

  /** Read the element just opened into a tree. */
  tree(): XmlElement {
    const root: XmlElement = { name: this.name, attrs: this.attrs(), children: [] };
    if (this.selfClosing) return root;
    const stack = [root];
    for (;;) {
      const parent = stack[stack.length - 1] as XmlElement;
      const token = this.next();
      if (token === TEXT) parent.children.push(this.text);
      else if (token === OPEN) {
        const node: XmlElement = { name: this.name, attrs: this.attrs(), children: [] };
        parent.children.push(node);
        if (!this.selfClosing) stack.push(node);
      } else if (token === CLOSE) {
        if (this.name !== parent.name) throw new Error(`Invalid XML: </${this.name}> closes <${parent.name}>`);
        stack.pop();
        if (!stack.length) return root;
      } else throw new Error('Unexpected end of XML');
    }
  }
}

export function readAttributes(xml: string, from: number, to: number): Record<string, string> {
  const out: Record<string, string> = {};
  let i = from;
  while (i < to) {
    while (i < to && isSpace(xml.charCodeAt(i))) i++;
    const equals = xml.indexOf('=', i);
    if (equals < 0 || equals >= to) break;
    const name = xml.slice(i, equals).trim();
    let open = equals + 1;
    while (isSpace(xml.charCodeAt(open))) open++;
    const quote = xml.charCodeAt(open);
    if (quote !== QUOTE && quote !== APOSTROPHE) throw new Error(`Invalid XML attribute: ${name}`);
    const close = xml.indexOf(quote === QUOTE ? '"' : "'", open + 1);
    if (close < 0 || close > to) throw new Error(`Invalid XML attribute: ${name}`);
    out[name] = decodeXml(xml.slice(open + 1, close).replace(/\r\n|[\r\n\t]/g, ' '));
    i = close + 1;
  }
  return out;
}

/** Finds an element's opening tag in source text: its prefix, its attributes, and "/" when it is empty. A quoted value may hold a ">". */
export const openingTag = (name: string): RegExp =>
  new RegExp(`<((?:[\\w.-]+:)?)${name}((?:\\s+[\\w.:-]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*)\\s*(\\/?)>`);

export function parseXml(xml: string): XmlElement {
  const scan = new XmlScanner(xml);
  for (;;) {
    const token = scan.next();
    if (token === OPEN) return scan.tree();
    if (token === END) throw new Error('Empty XML part');
  }
}

export const element = (name: string, attrs: Record<string, string> = {}, children: XmlNode[] = []): XmlElement => ({ name, attrs, children });
export const isElement = (node: XmlNode): node is XmlElement => typeof node !== 'string' && 'name' in node;

/** Child elements, optionally only those with a local name. */
export function kids(node: XmlElement | undefined, name?: string): XmlElement[] {
  return node ? node.children.filter((c): c is XmlElement => isElement(c) && (!name || localName(c) === name)) : [];
}
export function child(node: XmlElement | undefined, name: string): XmlElement | undefined {
  return node?.children.find((c): c is XmlElement => isElement(c) && localName(c) === name);
}
export function descendants(node: XmlElement | undefined, name: string): XmlElement[] {
  return kids(node).flatMap((c) => [...(localName(c) === name ? [c] : []), ...descendants(c, name)]);
}
export function textOf(node: XmlElement | undefined): string {
  return node ? node.children.map((c) => typeof c === 'string' ? c : isElement(c) ? textOf(c) : '').join('') : '';
}
export function xmlOf(node: XmlElement): string {
  return tag(node.name, node.attrs, node.children.map((c) => typeof c === 'string' ? escapeText(c) : isElement(c) ? xmlOf(c) : c.raw).join(''));
}

/** The attribute's value, whatever prefix the file gives it. */
export function attrOf(node: XmlElement, local: string): string | undefined {
  if (node.attrs[local] !== undefined) return node.attrs[local];
  for (const key in node.attrs) if (key.endsWith(`:${local}`)) return node.attrs[key];
  return undefined;
}
/** A relationship id: `id` with a prefix, which tells it from an element's own `id`. */
export function relIdOf(node: XmlElement | undefined): string | undefined {
  for (const key in node?.attrs) if (key.endsWith(':id') && !key.startsWith('xmlns')) return node?.attrs[key];
  return undefined;
}

export const isOn = (value: string | undefined): boolean => value === '1' || value === 'true' || value === 'on';
/** A boolean attribute that may be absent. */
export const flag = (value: string | undefined): boolean | undefined => value === undefined ? undefined : isOn(value);
export const number = (value: string | undefined): number | undefined => {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isNaN(n) ? undefined : n;
};
