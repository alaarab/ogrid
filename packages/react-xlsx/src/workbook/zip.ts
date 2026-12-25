// ZIP reading and writing for .xlsx packages. Entries inflate on first use,
// and an entry nobody changed is written back with its compressed bytes as
// they were.

import { Deflate, Inflate, inflateSync } from 'fflate';
import { Turns, type Steps } from './steps';

export interface RawEntry {
  data: Uint8Array;
  method: number;
  crc: number;
  size: number;
}

interface Entry { offset: number; compressed: number; size: number; crc: number; method: number }

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END_RECORD = 0x06054b50;
const DESCRIPTOR = 0x08074b50;
const UTF8 = 0x0800;
const HAS_DESCRIPTOR = 0x0008;
/** 1980-01-01, the earliest date ZIP can hold: the same workbook always gives the same bytes. */
const DOS_DATE = 0x0021;
const MAX_32 = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (let i = 0; i < data.length; i++) c = (CRC_TABLE[(c ^ (data[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return ~c >>> 0;
}

/** ZIP names use "/", have no leading slash and compare without case in an Office package. */
const keyOf = (name: string) => name.replace(/\\/g, '/').replace(/^\//, '').toLowerCase();

/** What a package holds, by key, and its names as the file spells them, without a leading slash. */
class Directory {
  readonly entries = new Map<string, Entry>();
  readonly names: string[] = [];

  /** @param maxBytes Limit on the total size of all entries once inflated. */
  constructor(view: DataView, count: number, maxBytes: number) {
    const end = view.byteLength;
    let pos = 0;
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (pos + 46 > end || view.getUint32(pos, true) !== CENTRAL) throw new Error('Invalid XLSX ZIP entry');
      const flags = view.getUint16(pos + 8, true);
      const nameLength = view.getUint16(pos + 28, true);
      const extraLength = view.getUint16(pos + 30, true);
      const next = pos + 46 + nameLength + extraLength + view.getUint16(pos + 32, true);
      if (next > end) throw new Error('Invalid XLSX ZIP entry');
      if (flags & 1) throw new Error('Password-protected files are not supported');
      const entry: Entry = {
        method: view.getUint16(pos + 10, true),
        crc: view.getUint32(pos + 16, true),
        compressed: view.getUint32(pos + 20, true),
        size: view.getUint32(pos + 24, true),
        offset: view.getUint32(pos + 42, true),
      };
      if (entry.size === MAX_32 || entry.compressed === MAX_32 || entry.offset === MAX_32) {
        readZip64(view, pos + 46 + nameLength, extraLength, entry);
      }
      total += entry.size;
      if (total > maxBytes) throw new Error(`XLSX exceeds maxUncompressedBytes (${maxBytes})`);
      const name = new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + pos + 46, nameLength)).replace(/\\/g, '/').replace(/^\//, '');
      if (!name.endsWith('/') && !this.entries.has(keyOf(name))) {
        this.entries.set(keyOf(name), entry);
        this.names.push(name);
      }
      pos = next;
    }
    if (pos !== end) throw new Error('Invalid XLSX ZIP directory');
  }

  get(name: string): Entry | undefined { return this.entries.get(keyOf(name)); }
}

/** Where an entry's data starts, from the 30 bytes in front of its name. */
function dataStart(head: Uint8Array, entry: Entry, name: string): number {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head.length < 30 || view.getUint32(0, true) !== LOCAL) throw new Error(`Invalid XLSX ZIP entry: ${name}`);
  return entry.offset + 30 + view.getUint16(26, true) + view.getUint16(28, true);
}

export class ZipReader {
  private constructor(private readonly directory: Directory, private readonly fetch: (entry: Entry, name: string) => Uint8Array) {}

  static from(bytes: Uint8Array, maxBytes = Number.POSITIVE_INFINITY): ZipReader {
    const { count, offset, size } = findDirectory(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0);
    return new ZipReader(new Directory(new DataView(bytes.buffer, bytes.byteOffset + offset, size), count, maxBytes), (entry, name) => {
      const from = dataStart(bytes.subarray(entry.offset, entry.offset + 30), entry, name);
      if (from + entry.compressed > bytes.length) throw new Error(`Invalid XLSX ZIP entry: ${name}`);
      return bytes.subarray(from, from + entry.compressed);
    });
  }
  /** @internal A reader over the entries of a blob that were loaded beforehand. */
  static loaded(directory: Directory, data: ReadonlyMap<Entry, Uint8Array>): ZipReader {
    return new ZipReader(directory, (entry, name) => {
      const bytes = data.get(entry);
      if (!bytes) throw new Error(`${name} was not loaded`);
      return bytes;
    });
  }

  get names(): readonly string[] { return this.directory.names; }
  has(name: string): boolean { return this.directory.get(name) !== undefined; }

  /** The entry exactly as stored, to copy into another package. */
  raw(name: string): RawEntry | undefined {
    const entry = this.directory.get(name);
    return entry && { data: this.fetch(entry, name), method: entry.method, crc: entry.crc, size: entry.size };
  }

  read(name: string): Uint8Array | undefined {
    const entry = this.raw(name);
    if (!entry) return undefined;
    if (entry.method !== 0 && entry.method !== 8) throw new Error(`Unsupported ZIP compression in ${name}`);
    // The declared size bounds the output, so a lying directory can't exhaust memory.
    const out = entry.method === 0 ? entry.data : inflateSync(entry.data, { out: new Uint8Array(entry.size) });
    if (out.length !== entry.size || crc32(out) !== entry.crc) throw new Error(`Damaged XLSX entry: ${name}`);
    return out;
  }

  /** An entry's text, a piece at a time. */
  *pieces(name: string): Iterable<string> {
    const entry = this.directory.get(name);
    if (!entry) return;
    const data = this.fetch(entry, name);
    const unpacker = new TextUnpacker(entry, name);
    for (let at = 0; at < data.length; at += unpacker.slice) {
      yield unpacker.push(data.subarray(at, at + unpacker.slice), at + unpacker.slice >= data.length);
    }
  }

  /** Inflate just enough of an entry for `enough` to accept its text. */
  peek(name: string, enough: (text: string) => boolean): string {
    const entry = this.raw(name);
    if (!entry) return '';
    const decoder = new TextDecoder();
    if (entry.method === 0) return decoder.decode(entry.data);
    let text = '';
    const inflate = new Inflate((chunk, final) => { text += decoder.decode(chunk, { stream: !final }); });
    for (let at = 0; at < entry.data.length && !enough(text); at += 2048) {
      inflate.push(entry.data.subarray(at, at + 2048), at + 2048 >= entry.data.length);
    }
    return text;
  }
}

export interface PieceOptions {
  signal?: AbortSignal;
  /** Told how many compressed bytes have been read so far. */
  onProgress?: (bytes: number) => void;
}
/** Compressed bytes to read from a blob at a time. */
const READ = 1 << 18;
/** Text to unpack at a time, more or less. */
const PIECE = 1 << 19;

/** Reads text the way that its first bytes say. XML is UTF-8 unless a byte order mark or its first line says otherwise. */
export function decoderFor(start: Uint8Array): TextDecoder {
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder('utf-16le');
  if (start[0] === 0xfe && start[1] === 0xff) return new TextDecoder('utf-16be');
  const named = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([\w.:-]+)["']/.exec(String.fromCharCode(...start.subarray(0, 200)))?.[1];
  try {
    return new TextDecoder(named && !/^utf-?16/i.test(named) ? named : 'utf-8');
  } catch {
    return new TextDecoder();
  }
}

/** Unpacks an entry's text bit by bit. */
class TextUnpacker {
  /** Compressed bytes to put in at a time. */
  readonly slice: number;
  private readonly inflate: Inflate | undefined;
  private decoder: TextDecoder | undefined;
  private text = '';
  private size = 0;
  private crc = 0;

  constructor(private readonly entry: Entry, private readonly name: string) {
    if (entry.method !== 0 && entry.method !== 8) throw new Error(`Unsupported ZIP compression in ${name}`);
    if (!entry.compressed && (entry.size || entry.crc)) throw new Error(`Damaged XLSX entry: ${name}`);
    this.slice = Math.max(1024, Math.min(1 << 16, Math.ceil(PIECE * entry.compressed / Math.max(1, entry.size))));
    if (entry.method === 8) this.inflate = new Inflate((chunk, last) => this.add(chunk, last));
  }

  private add(chunk: Uint8Array, last: boolean): void {
    this.size += chunk.length;
    // The declared sizes were checked against the limit, so a lying entry can't get past it.
    if (this.size > this.entry.size || (last && this.size < this.entry.size)) throw new Error(`Damaged XLSX entry: ${this.name}`);
    this.crc = crc32(chunk, this.crc);
    if (last && this.crc !== this.entry.crc) throw new Error(`Damaged XLSX entry: ${this.name}`);
    this.decoder ??= decoderFor(chunk);
    this.text += this.decoder.decode(chunk, { stream: !last });
  }
  push(data: Uint8Array, last: boolean): string {
    if (this.inflate) this.inflate.push(data, last);
    else this.add(data, last);
    const { text } = this;
    this.text = '';
    return text;
  }
}

/** Reads a package from a blob or file without ever holding all of it. */
export class BlobZip {
  private constructor(private readonly blob: Blob, private readonly directory: Directory) {}

  static async open(blob: Blob, maxBytes = Number.POSITIVE_INFINITY): Promise<BlobZip> {
    const at = Math.max(0, blob.size - 65_633);
    const { count, offset, size } = findDirectory(new DataView(await blob.slice(at).arrayBuffer()), at);
    if (size > maxBytes) throw new Error(`XLSX exceeds maxUncompressedBytes (${maxBytes})`);
    return new BlobZip(blob, new Directory(new DataView(await blob.slice(offset, offset + size).arrayBuffer()), count, maxBytes));
  }

  compressed(name: string): number { return this.directory.get(name)?.compressed ?? 0; }

  /** Load some entries, to read them at will. */
  async load(wanted: (name: string) => boolean): Promise<ZipReader> {
    const data = new Map<Entry, Uint8Array>();
    await Promise.all(this.directory.names.filter(wanted).map(async (name) => {
      const entry = this.directory.get(name) as Entry;
      const from = await this.start(entry, name);
      data.set(entry, new Uint8Array(await this.blob.slice(from, from + entry.compressed).arrayBuffer()));
    }));
    return ZipReader.loaded(this.directory, data);
  }
  private async start(entry: Entry, name: string): Promise<number> {
    const from = dataStart(new Uint8Array(await this.blob.slice(entry.offset, entry.offset + 30).arrayBuffer()), entry, name);
    if (from + entry.compressed > this.blob.size) throw new Error(`Invalid XLSX ZIP entry: ${name}`);
    return from;
  }

  /** An entry's text, a piece at a time. */
  async *pieces(name: string, { signal, onProgress }: PieceOptions = {}): AsyncGenerator<string, void, undefined> {
    const entry = this.directory.get(name);
    if (!entry) throw new Error(`Missing XLSX part: ${name}`);
    const from = await this.start(entry, name);
    const unpacker = new TextUnpacker(entry, name);
    const turns = new Turns(signal);
    // Reading from a blob takes a while however little it is, so more is read than unpacked at once.
    for (let at = 0; at < entry.compressed; at += READ) {
      signal?.throwIfAborted();
      const bytes = new Uint8Array(await this.blob.slice(from + at, from + Math.min(at + READ, entry.compressed)).arrayBuffer());
      for (let pos = 0; pos < bytes.length; pos += unpacker.slice) {
        const end = Math.min(pos + unpacker.slice, bytes.length);
        const piece = unpacker.push(bytes.subarray(pos, end), at + end === entry.compressed);
        if (piece) yield piece;
        onProgress?.(at + end);
        await turns.next();
      }
    }
  }
}

function readZip64(view: DataView, from: number, length: number, entry: Entry): void {
  for (let at = from; at + 4 <= from + length; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) !== 1) continue;
    // Only the values that overflowed are present, in this order.
    let value = at + 4;
    const end = Math.min(value + view.getUint16(at + 2, true), from + length);
    for (const key of ['size', 'compressed', 'offset'] as const) {
      if (entry[key] !== MAX_32) continue;
      if (value + 8 > end) throw new Error('Invalid XLSX ZIP entry');
      entry[key] = uint64(view, value);
      value += 8;
    }
    return;
  }
  throw new Error('Invalid XLSX ZIP entry');
}

const uint64 = (view: DataView, at: number) => view.getUint32(at, true) + view.getUint32(at + 4, true) * 2 ** 32;

/** Find the list of entries. `view` is the end of the file, from byte `base` on; what comes back counts from the file's start. */
function findDirectory(view: DataView, base: number): { count: number; offset: number; size: number } {
  const length = view.byteLength;
  let at = -1;
  for (let pos = length - 22; pos >= Math.max(0, length - 65557); pos--) {
    if (view.getUint32(pos, true) === END_RECORD && pos + 22 + view.getUint16(pos + 20, true) <= length) { at = pos; break; }
  }
  if (at < 0) throw new Error('Invalid XLSX ZIP directory');
  let count = view.getUint16(at + 10, true);
  let size = view.getUint32(at + 12, true);
  let offset = view.getUint32(at + 16, true);
  if (view.getUint32(at + 4, true) !== 0 || view.getUint16(at + 8, true) !== count) {
    throw new Error('Multi-volume XLSX files are not supported');
  }
  let limit = at;
  if (count === 0xffff || size === MAX_32 || offset === MAX_32) {
    // The real counts live in the ZIP64 end record, named by its locator.
    const locator = at - 20;
    const record = locator >= 0 && view.getUint32(locator, true) === 0x07064b50 ? uint64(view, locator + 8) - base : -1;
    if (record < 0 || record + 56 > locator || view.getUint32(record, true) !== 0x06064b50) throw new Error('Invalid XLSX ZIP directory');
    count = uint64(view, record + 32);
    size = uint64(view, record + 40);
    offset = uint64(view, record + 48);
    limit = record;
  }
  if (offset + size > base + limit) throw new Error('Invalid XLSX ZIP directory');
  return { count, offset, size };
}

export type CompressionLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** Writes entries to `sink` in order, so a large file never has to exist twice in memory. */
export class ZipWriter {
  private offset = 0;
  private readonly directory: Array<{ name: Uint8Array; flags: number; method: number; crc: number; compressed: number; size: number; offset: number }> = [];
  private readonly encoder = new TextEncoder();
  private open = false;

  constructor(private readonly sink: (chunk: Uint8Array) => void, private readonly level: CompressionLevel = 6) {}

  private write(chunk: Uint8Array): void {
    this.sink(chunk);
    this.offset += chunk.length;
  }

  private header(name: Uint8Array, flags: number, method: number, crc: number, compressed: number, size: number): void {
    const head = new Uint8Array(30 + name.length);
    const view = new DataView(head.buffer);
    view.setUint32(0, LOCAL, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, flags, true);
    view.setUint16(8, method, true);
    view.setUint16(12, DOS_DATE, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, compressed, true);
    view.setUint32(22, size, true);
    view.setUint16(26, name.length, true);
    head.set(name, 30);
    this.write(head);
  }

  private record(name: Uint8Array, offset: number, flags: number, method: number, crc: number, compressed: number, size: number): void {
    if (offset > MAX_32 || compressed > MAX_32 || size > MAX_32) throw new Error('XLSX files over 4 GB are not supported');
    this.directory.push({ name, offset, flags, method, crc, compressed, size });
  }

  /** Copy an entry of another package without inflating it. */
  copy(name: string, entry: RawEntry): void {
    const encoded = this.encoder.encode(name);
    const { offset } = this;
    this.header(encoded, UTF8, entry.method, entry.crc, entry.data.length, entry.size);
    this.write(entry.data);
    this.record(encoded, offset, UTF8, entry.method, entry.crc, entry.data.length, entry.size);
  }

  /** Add an entry from bytes, text, or text produced piece by piece. */
  *add(name: string, content: Uint8Array | string | Iterable<string>): Steps {
    if (content instanceof Uint8Array && this.level === 0) {
      this.copy(name, { data: content, method: 0, crc: crc32(content), size: content.length });
      return;
    }
    const chunks: Uint8Array[] = [];
    let compressed = 0;
    const { finish, push } = this.compressor((chunk) => { chunks.push(chunk); compressed += chunk.length; });
    if (content instanceof Uint8Array) push(content);
    else for (const piece of batched(typeof content === 'string' ? [content] : content)) { push(this.encoder.encode(piece)); yield; }
    const { crc, size } = finish();
    const encoded = this.encoder.encode(name);
    const { offset } = this;
    this.header(encoded, UTF8, 8, crc, compressed, size);
    for (const chunk of chunks) this.write(chunk);
    this.record(encoded, offset, UTF8, 8, crc, compressed, size);
  }

  private compressor(out: (chunk: Uint8Array) => void) {
    let crc = 0;
    let size = 0;
    const deflate = new Deflate({ level: this.level }, out);
    return {
      push: (data: Uint8Array) => {
        crc = crc32(data, crc);
        size += data.length;
        deflate.push(data);
      },
      finish: () => { deflate.push(new Uint8Array(0), true); return { crc, size }; },
    };
  }

  /** Start an entry whose content arrives over time. Only one can be open. */
  stream(name: string): { write(text: string): void; close(): void } {
    if (this.open) throw new Error('Finish the current worksheet before starting another');
    this.open = true;
    const encoded = this.encoder.encode(name);
    const { offset } = this;
    const flags = UTF8 | HAS_DESCRIPTOR;
    this.header(encoded, flags, 8, 0, 0, 0);
    let compressed = 0;
    const { finish, push } = this.compressor((chunk) => { compressed += chunk.length; this.write(chunk); });
    return {
      write: (text) => push(this.encoder.encode(text)),
      close: () => {
        const { crc, size } = finish();
        const tail = new DataView(new ArrayBuffer(16));
        tail.setUint32(0, DESCRIPTOR, true);
        tail.setUint32(4, crc, true);
        tail.setUint32(8, compressed, true);
        tail.setUint32(12, size, true);
        this.write(new Uint8Array(tail.buffer));
        this.record(encoded, offset, flags, 8, crc, compressed, size);
        this.open = false;
      },
    };
  }

  finish(): void {
    const start = this.offset;
    if (this.directory.length > 0xfffe) throw new Error('Too many parts for an XLSX file');
    for (const entry of this.directory) {
      const head = new Uint8Array(46 + entry.name.length);
      const view = new DataView(head.buffer);
      view.setUint32(0, CENTRAL, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 20, true);
      view.setUint16(8, entry.flags, true);
      view.setUint16(10, entry.method, true);
      view.setUint16(14, DOS_DATE, true);
      view.setUint32(16, entry.crc, true);
      view.setUint32(20, entry.compressed, true);
      view.setUint32(24, entry.size, true);
      view.setUint16(28, entry.name.length, true);
      view.setUint32(42, entry.offset, true);
      head.set(entry.name, 46);
      this.write(head);
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, END_RECORD, true);
    end.setUint16(8, this.directory.length, true);
    end.setUint16(10, this.directory.length, true);
    end.setUint32(12, this.offset - start, true);
    end.setUint32(16, start, true);
    if (this.offset > MAX_32) throw new Error('XLSX files over 4 GB are not supported');
    this.write(new Uint8Array(end.buffer));
  }
}

/** Join small pieces before encoding: one call per cell would cost more than the compression. */
function* batched(pieces: Iterable<string>): Iterable<string> {
  let text = '';
  for (const piece of pieces) {
    text += piece;
    if (text.length >= 65536) { yield text; text = ''; }
  }
  if (text) yield text;
}
