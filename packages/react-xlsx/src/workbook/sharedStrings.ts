// The table of texts that sheets refer to by number.

import { readRuns, runsXml, textXml } from './notes';
import { MAIN_NS } from './styles';
import { freeze, type CellRichTextValue } from './types';
import { child, decodeExcelText, decodeXml, kids, localName, OPEN, tag, textOf, XmlScanner, XML_HEADER, type XmlElement } from './xml';

export type SharedString = string | CellRichTextValue;

/** Text of an `<si>` or `<is>` element. Readings for Japanese text (`rPh`) are not part of it. */
export function readText(node: XmlElement): SharedString {
  if (kids(node, 'r').length) return freeze({ richText: readRuns({ ...node, children: node.children.filter((item) => typeof item === 'object' && 'name' in item && localName(item) !== 'rPh') }) });
  return decodeExcelText(textOf(child(node, 't')));
}

/** What goes into an `<si>` or `<is>` element. */
export const sharedXml = (value: SharedString): string => typeof value === 'string' ? textXml(value) : runsXml(value.richText);

/** Visit every entry with its place in the source. */
export function eachString(xml: string, visit: (value: () => SharedString, from: number, to: number) => void): void {
  const scan = new XmlScanner(xml);
  let pos = /<(?:[\w.-]+:)?sst\b[^>]*>/.exec(xml)?.index ?? xml.length;
  pos = xml.indexOf('>', pos) + 1;
  while (pos > 0) {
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

export function readStrings(xml: string | undefined): SharedString[] {
  const out: SharedString[] = [];
  if (xml) eachString(xml, (value) => { out.push(value()); });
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
  get size(): number { return this.values.length; }

  /** Entries nobody uses any more are blanked, so text deleted from a sheet is gone from the file. */
  *toXml(source: string | undefined): Iterable<string> {
    const places: Array<[number, number]> = [];
    const root = source ? /<(?:[\w.-]+:)?sst\b[^>]*>/.exec(source)?.[0] ?? '' : '';
    if (source) eachString(source, (_, from, to) => { places.push([from, to]); });
    const namespaces = Object.fromEntries([...root.matchAll(/(xmlns(?::[\w.-]+)?)=["']([^"']*)["']/g)].map((match) => [match[1] as string, match[2] as string]));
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
