// Files too large to hold: reading and writing them a stretch of rows at a
// time. Rows and cells are the same objects as everywhere else.

import { FormulaValue, type Row } from './cells';
import { placeKey } from './references';
import { SourcePackage } from './package';
import { SheetStream, type SheetContext } from './readSheet';
import { workbookFrom, type ReadXlsxOptions, type WorkbookFile } from './readWorkbook';
import type { RowHandler } from './rowParser';
import { SheetContent } from './sheetContent';
import { runInTurns } from './steps';
import { Workbook, type AddWorksheetOptions } from './workbook';
import { WorkbookOutput, type WriteXlsxOptions } from './writeWorkbook';
import type { RowInput, Worksheet } from './worksheet';
import { SheetXml } from './writeSheet';
import { BlobZip, ZipWriter, type PieceOptions } from './zip';

/** Parts that streaming has no use for, and the sheets, which it reads bit by bit. */
const LATER = /(?:^|\/)(?:worksheets|chartsheets|dialogsheets|macrosheets|media|drawings|charts|embeddings|pivot\w*|externalLinks|printerSettings|threadedComments|ctrlProps|activeX)\/|\.bin$/i;

export interface OpenXlsxOptions extends ReadXlsxOptions {
  signal?: AbortSignal;
}

export class XlsxStreamReader {
  private constructor(
    private readonly zip: BlobZip,
    /**
     * Sheet names, styles, defined names and properties. Its worksheets have
     * no cells; once a sheet's rows have been read it has its settings.
     */
    readonly workbook: Workbook,
  ) {}

  /** @internal Use `openXlsxStream`. */
  static async open(blob: Blob, { maxUncompressedBytes, signal }: OpenXlsxOptions = {}): Promise<XlsxStreamReader> {
    signal?.throwIfAborted();
    const zip = await BlobZip.open(blob, maxUncompressedBytes);
    const workbook = workbookFrom(new SourcePackage(await zip.load((name) => !LATER.test(name))));
    await runInTurns((workbook.source as WorkbookFile).readStrings(), signal);
    for (const sheet of workbook.worksheets) sheet.opened = new SheetContent(sheet);
    return new XlsxStreamReader(zip, workbook);
  }

  /** @internal What the file says it is: a workbook or a template, with or without macros. */
  get type(): string {
    const { pkg, part } = this.workbook.source as WorkbookFile;
    return pkg.typeOf(part);
  }

  /** Compressed size of a sheet, for progress. */
  size(sheet: Worksheet): number { return this.zip.compressed(sheet.part as string); }

  /** A sheet's rows, one by one. A row is free to be thrown away once the next one is asked for. */
  async *rows(sheet: string | number | Worksheet, options?: PieceOptions): AsyncGenerator<Row, void, undefined> {
    for await (const rows of this.batches(sheet, options)) yield* rows;
  }

  /** A sheet's rows in stretches of whatever has been unpacked, which saves waiting for every row. */
  batches(sheet: string | number | Worksheet, options?: PieceOptions): AsyncGenerator<readonly Row[], void, undefined> {
    return this.read(sheet, options);
  }

  /** @internal Read with a handler of one's own, which then gets the rows instead. */
  async *read(which: string | number | Worksheet, options?: PieceOptions, handler?: (context: SheetContext) => RowHandler): AsyncGenerator<readonly Row[], void, undefined> {
    const { workbook } = this;
    const sheet = typeof which === 'object' ? which : workbook.getWorksheet(which);
    if (!sheet?.part || sheet.workbook !== workbook) throw new Error(`No worksheet ${typeof which === 'object' ? which.name : which}`);
    const content = new SheetContent(sheet);
    sheet.opened = content;
    const stream = new SheetStream(content, (workbook.source as WorkbookFile).context(workbook), handler);
    for await (const piece of this.zip.pieces(sheet.part, options)) {
      const rows = stream.push(piece);
      if (rows.length || handler) yield rows;
    }
    stream.finish();
  }
}

/** Open an .xlsx file to read its rows without loading all of it. In Node, `fs.openAsBlob(path)` gives the blob. */
export const openXlsxStream = (blob: Blob, options?: OpenXlsxOptions): Promise<XlsxStreamReader> => XlsxStreamReader.open(blob, options);

export interface XlsxStreamWriterOptions extends WriteXlsxOptions {
  /** `shared` keeps each text once, for smaller files. It takes memory for every different text. Default `inline`. */
  strings?: 'inline' | 'shared';
}

type Target = WritableStream<Uint8Array> | ((chunk: Uint8Array) => unknown);

/** Writes an .xlsx file row by row. Only rows that haven't been flushed are in memory. */
export class XlsxStreamWriter {
  /** For document properties, defined names, images. Add worksheets with `addWorksheet`. */
  readonly workbook = new Workbook();
  private readonly queue: Uint8Array[] = [];
  private failure?: { error: unknown; cleanup?: Promise<void> };
  private finished = false;
  private readonly zip: ZipWriter;
  private readonly send: (chunk: Uint8Array) => unknown;
  private readonly writer?: WritableStreamDefaultWriter<Uint8Array>;
  private output: WorkbookOutput | undefined;
  private current: { sheet: Worksheet; xml: SheetXml; entry: ReturnType<ZipWriter['stream']>; nextId: number } | undefined;
  private readonly done = new Set<Worksheet>();

  constructor(target: Target, private readonly options: XlsxStreamWriterOptions = {}) {
    this.zip = new ZipWriter((chunk) => { this.queue.push(chunk); }, options.compressionLevel);
    if (typeof target === 'function') {
      this.send = target;
    } else {
      const writer = target.getWriter();
      this.writer = writer;
      // With a zero high water mark, ready can stay pending forever.
      this.send = chunk => writer.write(chunk);
    }
  }

  private checkOutput(): void {
    if (this.failure) throw this.failure.error;
    if (this.finished) throw new Error('The workbook has already been finished');
  }

  /** Stop sending chunks and abort a writable stream. Discard any partial file. */
  async abort(reason: unknown = new Error('Excel export aborted')): Promise<void> {
    await this.stop(reason);
  }

  addWorksheet(name?: string, options?: AddWorksheetOptions): Worksheet {
    this.checkOutput();
    return this.workbook.addWorksheet(name, options);
  }

  /**
   * Write the rows a sheet has so far and let go of them. Column widths and
   * views have to be set before the first time. Sheets are written one after
   * the other: starting the next one finishes the one before.
   */
  async flush(sheet: Worksheet): Promise<void> {
    this.checkOutput();
    try {
      await this.writeRows(sheet);
    } catch (error) {
      return this.fail(error);
    }
  }

  private async writeRows(sheet: Worksheet): Promise<void> {
    const { rows } = sheet.content;
    if (this.done.has(sheet)) throw new Error(`Worksheet ${sheet.name} has already been finished`);
    if (this.current?.sheet !== sheet) {
      // The caller may have appended rows since the last flush.
      if (this.current) await this.writeRows(this.current.sheet);
      this.begin(sheet);
    }
    const { current, output } = this;
    if (!current || !output) return;
    const batch = rows.take();
    for (const row of batch) for (const cell of row.cells) {
      if (!(cell?.stored instanceof FormulaValue)) continue;
      const { source } = cell.stored;
      if (typeof source !== 'string' && source.row === row.number && source.col === cell.col) {
        (sheet.flushedMasters ??= new Map()).set(placeKey(source.row, source.col), source);
      }
    }
    const survey = output.survey(sheet.content, batch, current.nextId);
    current.nextId = survey.nextId;
    let text = '';
    for (const row of current.xml.rows(batch, survey)) {
      text += row;
      if (text.length >= 65536) { current.entry.write(text); text = ''; }
    }
    if (text) current.entry.write(text);
    await this.drain();
  }

  /** Add rows and write them as they come. */
  async addRows(sheet: Worksheet, rows: Iterable<RowInput> | AsyncIterable<RowInput>, batch = 1000): Promise<void> {
    this.checkOutput();
    try {
      let waiting = 0;
      for await (const row of rows) {
        this.checkOutput();
        sheet.addRow(row);
        if (++waiting >= batch) { await this.writeRows(sheet); waiting = 0; }
      }
      this.checkOutput();
      await this.writeRows(sheet);
    } catch (error) {
      return this.fail(error);
    }
  }

  /** Write everything that is left and end the file. */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.checkOutput();
    try {
      for (const sheet of this.workbook.worksheets) if (!this.done.has(sheet)) await this.writeRows(sheet);
      this.end();
      await runInTurns((this.output ?? new WorkbookOutput(this.workbook, true)).finish(this.zip));
      await this.drain();
      await this.writer?.close();
      this.checkOutput();
      this.finished = true;
      this.writer?.releaseLock();
    } catch (error) {
      return this.fail(error);
    }
  }

  private begin(sheet: Worksheet): void {
    this.end();
    this.output ??= new WorkbookOutput(this.workbook, this.options.strings !== 'shared');
    const xml = new SheetXml(sheet.content, this.output.partOf(sheet), this.output.context);
    const entry = this.zip.stream(xml.part);
    entry.write(xml.head(false));
    this.current = { sheet, xml, entry, nextId: 0 };
  }
  private end(): void {
    const { current } = this;
    if (!current) return;
    current.entry.write(current.xml.tail());
    current.entry.close();
    current.xml.finish(null);
    current.sheet.flushedMasters = undefined;
    this.done.add(current.sheet);
    this.current = undefined;
  }
  private async drain(): Promise<void> {
    this.checkOutput();
    for (const chunk of this.queue.splice(0)) {
      await this.send(chunk);
      this.checkOutput();
    }
  }

  private stop(error: unknown): Promise<void> | undefined {
    if (this.finished || this.failure) return this.failure?.cleanup;
    this.failure = { error };
    this.queue.length = 0;
    const { writer } = this;
    if (writer) {
      // A secondary abort error must never replace the first failure.
      this.failure.cleanup = writer.abort(error).catch(() => {}).finally(() => writer.releaseLock());
    }
    return this.failure.cleanup;
  }

  private async fail(error: unknown): Promise<never> {
    await this.stop(error);
    throw this.failure ? this.failure.error : error;
  }
}
