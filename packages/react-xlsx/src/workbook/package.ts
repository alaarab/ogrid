// An Office file is a ZIP of parts that point at each other through
// relationships. This finds parts by those pointers, never by their usual
// names, and puts together the package that gets saved.

import { escapeAttribute, kids, parseXml, tag, XML_HEADER } from './xml';
import type { Steps } from './steps';
import { decoderFor, ZipReader, type RawEntry, type ZipWriter } from './zip';

export interface Relationship {
  id: string;
  /** Full type URI. */
  type: string;
  /** Part name without a leading slash, an address outside the file, or `#Sheet1!A1`. */
  target: string;
  /** The target isn't a part. */
  external: boolean;
}
/** Last word of a relationship's type, the same in transitional and strict files: `worksheet`, `hyperlink`. */
export const kindOf = ({ type }: Relationship): string => type.slice(type.lastIndexOf('/') + 1);

const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function decodeText(bytes: Uint8Array): string {
  const decoder = decoderFor(bytes);
  const text = decoder.decode(bytes);
  // Text is saved as UTF-8, and has to say so.
  return decoder.encoding === 'utf-8' ? text : text.replace(/^(\s*<\?xml[^>]*?\sencoding\s*=\s*)(["'])[^"']*\2/, '$1$2UTF-8$2');
}

const relsPart = (part: string) => part.replace(/([^/]*)$/, '_rels/$1.rels');

function resolve(from: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const path = from.split('/').slice(0, -1);
  for (const step of target.split('/')) {
    if (step === '..') path.pop();
    else if (step && step !== '.') path.push(step);
  }
  return path.join('/');
}
function relative(from: string, target: string): string {
  const [a, b] = [from.split('/').slice(0, -1), target.split('/')];
  let shared = 0;
  while (shared < a.length && shared < b.length - 1 && a[shared] === b[shared]) shared++;
  return [...a.slice(shared).map(() => '..'), ...b.slice(shared)].join('/');
}

export class SourcePackage {
  private readonly defaults = new Map<string, string>();
  private readonly overrides = new Map<string, string>();
  private readonly known = new Map<string, readonly Relationship[]>();

  constructor(readonly zip: ZipReader) {
    const types = this.text('[Content_Types].xml');
    for (const { name, attrs } of kids(types ? parseXml(types) : undefined)) {
      const type = attrs.ContentType ?? '';
      if (name.endsWith('Default')) this.defaults.set((attrs.Extension ?? '').toLowerCase(), type);
      else if (attrs.PartName) this.overrides.set(attrs.PartName.replace(/^\//, '').toLowerCase(), type);
    }
  }

  has(part: string): boolean { return this.zip.has(part); }
  text(part: string): string | undefined {
    const bytes = this.zip.read(part);
    return bytes && decodeText(bytes);
  }
  typeOf(part: string): string {
    return this.overrides.get(part.toLowerCase()) ?? this.defaults.get(part.slice(part.lastIndexOf('.') + 1).toLowerCase()) ?? 'application/octet-stream';
  }
  /** What a part points to. The package's own list has the name ''. */
  rels(part: string): readonly Relationship[] {
    const known = this.known.get(part);
    if (known) return known;
    const xml = this.text(relsPart(part));
    const list = kids(xml ? parseXml(xml) : undefined, 'Relationship').map(({ attrs }): Relationship => {
      const target = attrs.Target ?? '';
      // A picture that links to a cell has "#Sheet1!A1" here, without saying it is external.
      const external = attrs.TargetMode === 'External' || target.startsWith('#');
      if (external) return { id: attrs.Id ?? '', type: attrs.Type ?? '', target, external };
      const path = resolve(part, target.split('#')[0] as string);
      return { id: attrs.Id ?? '', type: attrs.Type ?? '', target: this.has(path) ? path : safeDecode(path), external };
    });
    this.known.set(part, list);
    return list;
  }
  /** The part a relationship id leads to. */
  follow(part: string, id: string | undefined): string | undefined {
    const rel = id === undefined ? undefined : this.rels(part).find((item) => item.id === id);
    return rel && !rel.external && this.has(rel.target) ? rel.target : undefined;
  }
  /** Parts of one kind. */
  targets(part: string, kind: string): string[] {
    return this.rels(part).flatMap((rel) => !rel.external && kindOf(rel) === kind && this.has(rel.target) ? [rel.target] : []);
  }
}

function safeDecode(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

/** The relationships of a part being written. Ids that raw markup refers to stay as they were. */
export class RelationshipList {
  readonly items: Relationship[];
  private next = 1;
  private readonly ids: Set<string>;
  /** Ids by what they lead to. A sheet can have tens of thousands of links. */
  private readonly byTarget = new Map<string, string>();

  constructor(items: readonly Relationship[] = []) {
    this.items = [...items];
    this.ids = new Set(items.map(({ id }) => id));
    for (const rel of items) this.byTarget.set(keyOf(rel), rel.id);
  }

  add(kind: string, target: string, external = false): string {
    const type = kind.includes('/') ? kind : `${OFFICE_RELS}/${kind}`;
    const key = keyOf({ type, target, external });
    const same = this.byTarget.get(key);
    if (same !== undefined) return same;
    while (this.ids.has(`rId${this.next}`)) this.next++;
    const id = `rId${this.next}`;
    this.items.push({ id, type, target, external });
    this.ids.add(id);
    this.byTarget.set(key, id);
    return id;
  }
  /** Drop those of a kind, all of them or some. */
  drop(kind: string, which: (rel: Relationship) => boolean = () => true): void {
    this.keep((rel) => kindOf(rel) !== kind || !which(rel));
  }
  private keep(wanted: (rel: Relationship) => boolean): void {
    const kept = this.items.filter(wanted);
    for (const rel of this.items) if (!wanted(rel)) { this.ids.delete(rel.id); this.byTarget.delete(keyOf(rel)); }
    this.items.splice(0, this.items.length);
    for (const rel of kept) this.items.push(rel);
  }
  /** Drop those the part's text doesn't mention. */
  prune(xml: string): void {
    const mentioned = new Set<string | undefined>();
    for (const [, double, single] of xml.matchAll(/=\s*(?:"([^"<>]*)"|'([^'<>]*)')/g)) mentioned.add(double ?? single);
    this.keep(({ id }) => mentioned.has(escapeAttribute(id)));
  }
  toXml(part: string): string {
    return XML_HEADER + tag('Relationships', { xmlns: PACKAGE_RELS }, this.items.map(({ id, type, target, external }) =>
      tag('Relationship', { Id: id, Type: type, Target: external ? target : encodeURI(relative(part, target)), TargetMode: external && !target.startsWith('#') ? 'External' : undefined })).join(''));
  }
}

const keyOf = ({ type, target, external }: Omit<Relationship, 'id'>) => `${external} ${type} ${target}`;

/** `null` is a part that has already been written. */
type Content = Uint8Array | string | Iterable<string> | (() => string | Iterable<string>) | null;

export class PackageBuilder {
  private readonly parts = new Map<string, { type: string; content: Content | { copy: RawEntry }; rels?: string }>();

  /** @param change Gives new text for a carried part that has to follow an edit. `owner` is the part the walk started from. */
  constructor(private readonly source?: SourcePackage, private readonly change?: (part: string, type: string, owner: string) => string | undefined) {}

  has(part: string): boolean { return this.parts.has(part.toLowerCase()); }

  /** A name for a new part that neither the source nor this package uses: `xl/media/image3.png`. */
  freeName(stem: string, extension: string): string {
    const kind = `${stem}.${extension}`;
    for (let n = this.numbers.get(kind) ?? 1; ; n++) {
      const name = `${stem}${n}.${extension}`;
      if (this.has(name) || this.source?.has(name)) continue;
      this.numbers.set(kind, n);
      return name;
    }
  }
  /** Where to go on looking for a free name; those before it are taken. */
  private readonly numbers = new Map<string, number>();

  /** Add a part. A function is called when the package is written, after everything before it. */
  put(part: string, type: string, content: Content, rels?: RelationshipList): void {
    this.parts.set(part.toLowerCase(), { type, content, ...(rels?.items.length ? { rels: rels.toXml(part) } : {}) });
    this.names.set(part.toLowerCase(), part);
    for (const rel of rels?.items ?? []) if (!rel.external) this.keep(rel.target, part);
  }
  private readonly names = new Map<string, string>();

  /** Carry over a part of the source as it is, with all it points to. */
  keep(part: string, owner = part): void {
    const { source } = this;
    const copy = this.has(part) ? undefined : source?.zip.raw(part);
    if (!copy || !source) return;
    const type = source.typeOf(part);
    const changed = this.change?.(part, type, owner);
    const rels = source.rels(part);
    this.parts.set(part.toLowerCase(), { type, content: changed ?? { copy }, ...(rels.length ? { rels: new RelationshipList(rels).toXml(part) } : {}) });
    this.names.set(part.toLowerCase(), part);
    for (const rel of rels) if (!rel.external) this.keep(rel.target, owner);
  }

  *write(zip: ZipWriter, root: RelationshipList): Steps {
    yield* zip.add('[Content_Types].xml', this.contentTypes());
    yield* zip.add('_rels/.rels', root.toXml(''));
    for (const [key, { content, rels }] of this.parts) {
      const name = this.names.get(key) as string;
      if (content !== null && typeof content === 'object' && 'copy' in content) zip.copy(name, content.copy);
      else if (content !== null) yield* zip.add(name, typeof content === 'function' ? content() : content);
      if (rels) yield* zip.add(relsPart(name), rels);
    }
  }

  private contentTypes(): string {
    const defaults = new Map([['rels', 'application/vnd.openxmlformats-package.relationships+xml'], ['xml', 'application/xml']]);
    let overrides = '';
    for (const [key, { type }] of this.parts) {
      const extension = key.slice(key.lastIndexOf('.') + 1);
      // Pictures and the like go by extension; XML parts each say what they are.
      if (extension !== 'xml' && !defaults.has(extension)) defaults.set(extension, type);
      if (defaults.get(extension) !== type) overrides += tag('Override', { PartName: `/${this.names.get(key)}`, ContentType: type });
    }
    const list = [...defaults].map(([extension, type]) => `<Default Extension="${escapeAttribute(extension)}" ContentType="${escapeAttribute(type)}"/>`).join('');
    return XML_HEADER + tag('Types', { xmlns: 'http://schemas.openxmlformats.org/package/2006/content-types' }, list + overrides);
  }
}

const OLE_HEADER = [0xd0, 0xcf, 0x11, 0xe0];

/** Open a package, or say in plain words why these bytes aren't one. */
export function openPackage(data: ArrayBuffer | Uint8Array, maxUncompressedBytes?: number): SourcePackage {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (OLE_HEADER.every((byte, i) => bytes[i] === byte)) {
    const encrypted = [...'EncryptedPackage'].flatMap((ch) => [ch.charCodeAt(0), 0]);
    const found = bytes.some((byte, at) => byte === encrypted[0] && encrypted.every((other, i) => bytes[at + i] === other));
    throw new Error(found ? 'Password-protected files are not supported' : 'Old .xls files are not supported. Save the workbook as .xlsx first');
  }
  return new SourcePackage(ZipReader.from(bytes, maxUncompressedBytes));
}

export const isZip = (data: ArrayBuffer | Uint8Array): boolean => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data, 0, Math.min(4, data.byteLength));
  // "PK" by itself could also start a CSV file.
  return bytes[0] === 0x50 && bytes[1] === 0x4b && [0x0403, 0x0605, 0x0807].includes((bytes[2] ?? 0) + (bytes[3] ?? 0) * 256);
};
/** Bytes of an Office file from before 2007, or of an encrypted one. */
export const isCompoundFile = (data: ArrayBuffer | Uint8Array): boolean => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data, 0, Math.min(4, data.byteLength));
  return OLE_HEADER.every((byte, i) => bytes[i] === byte);
};
