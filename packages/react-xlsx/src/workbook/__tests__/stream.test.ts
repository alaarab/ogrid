import { describe, expect, test } from 'bun:test';
// The test page's own streams are something else.
import { WritableStream } from 'node:stream/web';
import { openXlsxStream, readXlsx, Workbook, writeXlsx, XlsxStreamWriter, type XlsxStreamWriterOptions } from '../index';
import { zipSync, unzipSync } from 'fflate';
import { ZipReader } from '../zip';
import { partsOf, withExcelJs, zipEntries } from './helpers';

const blobOf = (bytes: Uint8Array) => new Blob([bytes.slice()]);

async function written(fill: (writer: XlsxStreamWriter) => Promise<void>, options?: XlsxStreamWriterOptions): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const writer = new XlsxStreamWriter((chunk) => { chunks.push(chunk); }, options);
  await fill(writer);
  await writer.finish();
  return new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

describe('reading a file bit by bit', () => {
  function book(): Uint8Array {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Data');
    for (let i = 1; i <= 5000; i++) sheet.addRow([i, `text ${i % 7}`, new Date(Date.UTC(2024, 0, 1 + (i % 28)))]);
    sheet.getColumn(3).numFmt = 'yyyy-mm-dd';
    sheet.fillFormula('D1:D5000', 'A1*2', Array.from({ length: 5000 }, (_, i) => (i + 1) * 2));
    sheet.getCell('A1').font = { bold: true };
    sheet.mergeCells('F1:G2');
    workbook.addWorksheet('Empty');
    return writeXlsx(workbook);
  }

  test.each([1, 1000])('copies shared formulas and results in batches of %i', async (batch) => {
    const file = await openXlsxStream(blobOf(book()));
    async function* values() {
      for await (const row of file.rows('Data')) yield row.values;
    }
    const bytes = await written(writer => writer.addRows(writer.addWorksheet('Copy'), values(), batch));
    const copy = readXlsx(bytes).getWorksheet('Copy')!;
    expect(copy.rowCount).toBe(5000);
    for (let row = 1; row <= 5000; row++) {
      const cell = copy.getCell(row, 4);
      expect(cell.formula).toBe(`A${row}*2`);
      expect(cell.result).toBe(row * 2);
    }
  });

  test('a checksum error in an unopened sheet does not stop move compaction', () => {
    const source = new Workbook();
    source.addWorksheet('Healthy').addRow([1]);
    source.addWorksheet('Damaged').addRow([1234567]);
    const bytes = zipSync(unzipSync(writeXlsx(source)), { level: 0 });
    const part = 'xl/worksheets/sheet2.xml';
    const data = ZipReader.from(bytes).raw(part)!.data;
    const at = new TextDecoder().decode(data).indexOf('1234567');
    expect(at).toBeGreaterThan(0);
    data[at] = 57;
    const book = readXlsx(bytes);
    const healthy = book.getWorksheet('Healthy')!;
    for (let i = 0; i < 101; i++) healthy.insertRow(1, []);
    expect(healthy.getCell('A102').value).toBe(1);
    expect(() => book.getWorksheet('Damaged')!.getCell('A1')).toThrow('Damaged XLSX entry');
  });

  test('reports the worksheet when a digit changes in a stored ZIP entry', async () => {
    const workbook = new Workbook();
    workbook.addWorksheet('Data').addRow([1234567]);
    const bytes = zipSync(unzipSync(writeXlsx(workbook)), { level: 0 });
    const part = 'xl/worksheets/sheet1.xml';
    const data = ZipReader.from(bytes).raw(part)!.data;
    const at = new TextDecoder().decode(data).indexOf('1234567');
    expect(at).toBeGreaterThan(0);
    data[at] = 57;
    const message = `Damaged XLSX entry: ${part}`;
    expect(() => ZipReader.from(bytes).read(part)).toThrow(message);
    expect(() => readXlsx(bytes).getWorksheet('Data')?.getCell('A1')).toThrow(message);
    const file = await openXlsxStream(blobOf(bytes));
    await expect(file.rows('Data').next()).rejects.toThrow(message);
  });

  test('gives the same rows as reading it whole', async () => {
    const bytes = book();
    const whole = readXlsx(bytes).getWorksheet('Data');
    const file = await openXlsxStream(blobOf(bytes));
    expect(file.workbook.worksheets.map(({ name }) => name)).toEqual(['Data', 'Empty']);
    let count = 0;
    for await (const row of file.rows('Data')) {
      count++;
      if (row.number % 997 === 1) expect(row.values).toEqual(whole?.getRow(row.number).values as never);
      if (row.number === 1) expect(row.getCell(1).font?.bold).toBe(true);
    }
    expect(count).toBe(5000);
    // What comes after the rows in the file is known once they have been read.
    expect(file.workbook.getWorksheet('Data')?.merges).toEqual(['F1:G2']);
    for await (const _ of file.rows('Empty')) throw new Error('No rows expected');
  });

  test('columns and views are there before the first row', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Data', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRows([['a', 'b'], [1, 2]]);
    sheet.getColumn(2).width = 30;
    const file = await openXlsxStream(blobOf(writeXlsx(workbook)));
    for await (const row of file.rows('Data')) {
      expect(row.number).toBe(1);
      expect(file.workbook.getWorksheet('Data')?.getColumn(2).width).toBe(30);
      expect(file.workbook.getWorksheet('Data')?.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
      break;
    }
  });

  test('can be stopped, reports progress and says what is wrong', async () => {
    const file = await openXlsxStream(blobOf(book()));
    const stop = new AbortController();
    const seen: number[] = [];
    await (async () => { for await (const _ of file.batches('Data', { onProgress: (bytes) => { seen.push(bytes); } })) { /* Only the progress matters. */ } })();
    expect(seen[seen.length - 1]).toBe(file.size(file.workbook.getWorksheet('Data') as never));
    stop.abort();
    expect((async () => { for await (const _ of file.rows('Data', { signal: stop.signal })) throw new Error('Not stopped'); })()).rejects.toThrow(/abort/i);
    expect((async () => { for await (const _ of file.rows('Nope')) throw new Error('No such sheet'); })()).rejects.toThrow('No worksheet Nope');
    expect(openXlsxStream(new Blob(['nonsense']))).rejects.toThrow('Invalid XLSX ZIP directory');
    expect(openXlsxStream(blobOf(book()), { maxUncompressedBytes: 1000 })).rejects.toThrow('XLSX exceeds maxUncompressedBytes (1000)');
  });

  test('leaving the loop early is fine', async () => {
    const file = await openXlsxStream(blobOf(book()));
    for await (const row of file.rows('Data')) if (row.number === 3) break;
    let count = 0;
    for await (const _ of file.rows('Data')) count++;
    expect(count).toBe(5000);
  });
});

describe('writing a file bit by bit', () => {
  test('aborting from a callback stops the current flush and prevents completion', async () => {
    const reason = new Error('cancelled');
    let calls = 0;
    const writer: XlsxStreamWriter = new XlsxStreamWriter(() => {
      calls++;
      return writer.abort(reason);
    });
    const sheet = writer.addWorksheet();
    sheet.addRow(['partial']);
    await expect(writer.flush(sheet)).rejects.toBe(reason);
    await writer.abort();
    await expect(writer.finish()).rejects.toBe(reason);
    expect(calls).toBe(1);
  });

  test('an interrupted row source aborts the stream and preserves the source error', async () => {
    const reason = new Error('source disconnected');
    const aborted: unknown[] = [];
    const target = new WritableStream<Uint8Array>({
      abort(error) { aborted.push(error); throw new Error('cleanup failed'); },
    });
    const writer = new XlsxStreamWriter(target as globalThis.WritableStream<Uint8Array>);
    async function* interrupted() {
      yield [1];
      throw reason;
    }
    await expect(writer.addRows(writer.addWorksheet(), interrupted(), 1)).rejects.toBe(reason);
    await expect(writer.finish()).rejects.toBe(reason);
    expect(target.locked).toBe(false);
    expect(aborted).toEqual([reason]);
  });

  test('finishes and releases a stream with zero high water mark', async () => {
    const chunks: Uint8Array[] = [];
    const target = new WritableStream<Uint8Array>({ write(chunk) { chunks.push(chunk); } }, { highWaterMark: 0 });
    const writer = new XlsxStreamWriter(target as globalThis.WritableStream<Uint8Array>);
    writer.addWorksheet().addRow([42]);
    await writer.finish();
    expect(target.locked).toBe(false);
    const bytes = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
    expect(readXlsx(bytes).worksheets[0]?.getCell('A1').value).toBe(42);
  }, 2000);

  test.each(['write', 'close'])('releases a stream after a failed %s', async step => {
    const error = new Error(step);
    const target = new WritableStream<Uint8Array>({
      write() { if (step === 'write') throw error; },
      close() { if (step === 'close') throw error; },
    });
    const writer = new XlsxStreamWriter(target as globalThis.WritableStream<Uint8Array>);
    writer.addWorksheet().addRow([42]);
    await expect(writer.finish()).rejects.toBe(error);
    expect(target.locked).toBe(false);
    await expect(writer.finish()).rejects.toBe(error);
  });

  test('a rejected output chunk permanently fails the export with the original error', async () => {
    const full = new Error('disk full');
    let calls = 0;
    const writer = new XlsxStreamWriter(async () => { if (++calls === 1) throw full; });
    const sheet = writer.addWorksheet();
    sheet.addRow([1]);
    await expect(writer.flush(sheet)).rejects.toBe(full);
    await expect(writer.flush(sheet)).rejects.toBe(full);
    await expect(writer.addRows(sheet, [[2]])).rejects.toBe(full);
    await expect(writer.finish()).rejects.toBe(full);
    expect(calls).toBe(1);
  });

  test('switching sheets writes rows added after the previous flush', async () => {
    const bytes = await written(async writer => {
      const first = writer.addWorksheet('A');
      first.addRow([1]);
      await writer.flush(first);
      first.addRow([2]);
      const second = writer.addWorksheet('B');
      second.addRow([3]);
      await writer.flush(second);
    });
    const workbook = readXlsx(bytes);
    expect(workbook.getWorksheet('A')?.getCell('A2').value).toBe(2);
    expect(workbook.getWorksheet('B')?.getCell('A1').value).toBe(3);
  });

  test.each(['inline', 'shared'] as const)('with %s strings', async (strings) => {
    const bytes = await written(async (writer) => {
      writer.workbook.title = 'Streamed';
      const sheet = writer.addWorksheet('Big', { views: [{ state: 'frozen', ySplit: 1 }] });
      sheet.columns = [{ header: 'n', key: 'n', width: 12 }, { header: 't', key: 't' }, { header: 'f', key: 'f' }];
      sheet.mergeCells('E1:F1');
      await writer.addRows(sheet, (async function* () {
        for (let i = 0; i < 2500; i++) yield { n: i, t: ` <${i % 3}> `, f: { formula: `A${i + 2}+1`, result: i + 1 } };
      })(), 400);
      sheet.autoFilter = 'A1:C1';
      const second = writer.addWorksheet('Second');
      second.addRow(['x', { text: 'link', hyperlink: 'https://x.org' }]);
      second.getCell('A1').note = 'note';
    }, { strings });
    expect(zipEntries(bytes).slice(0, 2)).toEqual(['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
    expect(Object.keys(partsOf(bytes)).includes('xl/sharedStrings.xml')).toBe(strings === 'shared');
    for (const workbook of [readXlsx(bytes), await withExcelJs(bytes)]) {
      const sheet = workbook.getWorksheet('Big');
      expect(workbook.title).toBe('Streamed');
      expect(sheet?.rowCount).toBe(2501);
      expect(sheet?.getCell('B2501').value).toBe(' <0> ');
      expect(sheet?.getCell('C2501').value).toEqual({ formula: 'A2501+1', result: 2500 });
      expect(sheet?.getColumn(1).width).toBe(12);
      expect(sheet?.getCell('F1').isMerged).toBe(true);
      expect(workbook.getWorksheet('Second')?.getCell('A1').note).toBeDefined();
    }
  });

  test('shared dependents need no expanded formula after the master is flushed', async () => {
    const bytes = await written(async writer => {
      const sheet = writer.addWorksheet('S');
      sheet.addRow([1, { formula: 'A1*2', shareType: 'shared', result: 2 }]);
      await writer.flush(sheet);
      sheet.addRow([2, { sharedFormula: 'B1', result: 4 }]);
      await writer.flush(sheet);
      sheet.addRow([3, { sharedFormula: 'B1', result: 6 }]);
    });
    const sheet = readXlsx(bytes).getWorksheet('S')!;
    for (const row of [1, 2, 3]) {
      expect(sheet.getCell(row, 2).formula).toBe(`A${row}*2`);
      expect(sheet.getCell(row, 2).result).toBe(row * 2);
    }
  });

  test('shared formulas work across rows that were written apart', async () => {
    const bytes = await written(async (writer) => {
      const sheet = writer.addWorksheet('S');
      sheet.fillFormula('A1:A10', 'B1*2');
      await writer.flush(sheet);
      sheet.fillFormula('A11:A20', 'B11*3');
    });
    const sheet = readXlsx(bytes).getWorksheet('S');
    expect(['A1', 'A10', 'A11', 'A20'].map((at) => sheet?.getCell(at).formula)).toEqual(['B1*2', 'B10*2', 'B11*3', 'B20*3']);
  });

  test('to a stream that can only take so much at a time', async () => {
    const chunks: Uint8Array[] = [];
    let closed = false;
    const target = new WritableStream<Uint8Array>({
      write: async (chunk) => { await new Promise((resolve) => { setTimeout(resolve, 1); }); chunks.push(chunk); },
      close: () => { closed = true; },
    });
    const writer = new XlsxStreamWriter(target as globalThis.WritableStream<Uint8Array>);
    const sheet = writer.addWorksheet('S');
    await writer.addRows(sheet, Array.from({ length: 300 }, (_, i) => [i]), 50);
    await writer.finish();
    expect(closed).toBe(true);
    expect(readXlsx(new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer())).worksheets[0]?.rowCount).toBe(300);
  });

  test('rows that are gone can\'t be changed any more', async () => {
    const writer = new XlsxStreamWriter(() => {});
    const sheet = writer.addWorksheet('S');
    sheet.addRow([1]);
    await writer.flush(sheet);
    expect(() => sheet.getCell('A1')).toThrow('Row 1 has already been streamed');
    expect(sheet.addRow([2]).number).toBe(2);
  });
});
