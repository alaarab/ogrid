// The table of texts that sheets refer to by number.

import { readRuns, runsXml, textXml } from './notes';
import type { Steps } from './steps';
import { MAIN_NS } from './styles';
import { freeze, type CellRichTextValue } from './types';
import { child, decodeExcelText, decodeXml, kids, localName, OPEN, openingTag, readAttributes, tag, textOf, XmlScanner, XML_HEADER, type XmlElement } from './xml';

export type SharedString = string | CellRichTextValue;

/** Text of an `<si>` or `<is>` element. Readings for Japanese text (`rPh`) are not part of it. */
export function readText(node: XmlElement): SharedString {
  if (kids(node, 'r').length) return freeze({ richText: readRuns({ ...node, children: node.children.filter((item) => typeof item === 'object' && 'name' in item && localName(item) !== 'rPh') }) });
  return decodeExcelText(textOf(child(node, 't')));
}

/** What goes into an `<si>` or `<is>` element. */
export const sharedXml = (value: SharedString): string => typeof value === 'string' ? textXml(value) : runsXml(value.richText);

const ROOT = openingTag('sst');

/** Visit every entry from a position on, with its place in the text. */
function eachString(xml: string, start: number, visit: (value: () => SharedString, from: number, to: number) => void): void {
  const scan = new XmlScanner(xml);
  let pos = start;
  for (;;) {
    const at = xml.indexOf('<', pos);
    if (at < 0 || xml.charCodeAt(at + 1) === 47) return;
    // Nearly every entry is just <si><t>text</t></si>.
    if (xml.startsWith('<si><t', at)) {
      const open = xml.indexOf('>', at + 4);
      const close = xml.indexOf('<', open);
      if (xml.charCodeAt(open - 1) !== 47 && xml.startsWith('</t></si>', close)) {
        visit(() => decodeExcelText(decodeXml(breaks(xml.slice(open + 1, close)))), at, close + 9);
        pos = close + 9;
        continue;
      }
    }
    scan.pos = at;
    if (scan.next() !== OPEN) return;
    if (scan.local !== 'si') { scan.skip(); pos = scan.pos; continue; }
    const node = scan.tree();
    visit(() => readText(node), at, scan.pos);
    pos = scan.pos;
  }
}
const breaks = (text: string) => text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;

/** Read the table as its text comes in. */
export function* readStrings(pieces: Iterable<string>): Steps<SharedString[]> {
  const out: SharedString[] = [];
  const read = (xml: string) => eachString(xml, 0, (value) => { out.push(value()); });
  let text = '';
  let entryEnd: string | undefined;
  for (const piece of pieces) {
    text += piece;
    if (entryEnd === undefined) {
      const root = ROOT.exec(text);
      if (!root) continue;
      entryEnd = `</${root[1]}si>`;
      text = text.slice(root.index + root[0].length);
    }
    const upTo = text.lastIndexOf(entryEnd) + entryEnd.length;
    if (upTo >= entryEnd.length) {
      read(text.slice(0, upTo));
      text = text.slice(upTo);
    }
    yield;
  }
  if (entryEnd) read(text);
  return out;
}

/** Collects the texts of the sheets being saved. */
export class StringTable {
  private readonly ids = new Map<SharedString, number>();
  /** Where the source file has a text, so that its entry can be copied with details the model lacks. */
  private readonly origins = new Map<SharedString, number>();
  private readonly values: Array<SharedString | undefined>;
  private readonly from: number[];
  /** How often sheets refer to the table. */
  count = 0;

  /**
   * @param before The source file's table.
   * @param fixed Some sheets are copied as they are and go on using its numbers.
   */
  constructor(before: readonly SharedString[] = [], fixed = false) {
    for (let i = before.length - 1; i >= 0; i--) this.origins.set(before[i] as SharedString, i);
    this.values = fixed ? new Array(before.length) : [];
    this.from = fixed ? before.map((_, i) => i) : [];
    if (fixed) for (const [value, i] of this.origins) this.ids.set(value, i);
  }

  add(value: SharedString): number {
    this.count++;
    let id = this.ids.get(value);
    if (id === undefined) {
      id = this.values.length;
      this.ids.set(value, id);
      this.from[id] = this.origins.get(value) ?? -1;
    }
    this.values[id] = value;
    return id;
  }
  /** Note an entry some copied sheet uses. */
  keep(id: number): void {
    this.count++;
    if (id < this.values.length) this.values[id] ??= '';
  }
  /** Keep all of them, when nobody can tell which ones are used. */
  keepAll(): void {
    for (let id = 0; id < this.values.length; id++) this.values[id] ??= '';
  }
  get size(): number { return this.values.length; }

  /** Entries nobody uses any more are blanked, so text deleted from a sheet is gone from the file. */
  *toXml(source: string | undefined): Iterable<string> {
    const places: Array<[number, number]> = [];
    const match = source === undefined ? null : ROOT.exec(source);
    const root = match?.[0] ?? '';
    if (source && match) eachString(source, match.index + root.length, (_, from, to) => { places.push([from, to]); });
    const attrs = match?.[2] ?? '';
    const namespaces = Object.fromEntries(Object.entries(readAttributes(attrs, 0, attrs.length)).filter(([name]) => name.startsWith('xmlns')));
    yield `${XML_HEADER}${tag('sst', { xmlns: MAIN_NS, ...namespaces, count: this.count, uniqueCount: this.size }).slice(0, -2)}>`;
    for (let id = 0; id < this.values.length; id++) {
      const value = this.values[id];
      const place = places[this.from[id] as number];
      if (value === undefined) yield '<si><t/></si>';
      else if (place && source) yield source.slice(place[0], place[1]);
      else yield `<si>${sharedXml(value)}</si>`;
    }
    yield '</sst>';
  }
}
