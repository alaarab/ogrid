import { unzipSync, zipSync } from 'fflate';
import ExcelJS from 'exceljs';
import { writeXlsx, type Workbook } from '../index';

export const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Read bytes with ExcelJS, a second opinion on what we wrote. */
export async function withExcelJs(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.slice().buffer as ArrayBuffer);
  return workbook;
}
export async function fromExcelJs(workbook: ExcelJS.Workbook): Promise<Uint8Array> {
  return new Uint8Array(await workbook.xlsx.writeBuffer() as ArrayBuffer);
}

/** The parts of a saved workbook as text. */
export function partsOf(from: Workbook | Uint8Array): Record<string, string> {
  const files = unzipSync(from instanceof Uint8Array ? from : writeXlsx(from));
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]));
}

/** Change parts of a file as text, or add some. */
export function patch(bytes: Uint8Array, changes: Record<string, string | ((text: string) => string)>): Uint8Array {
  const files = unzipSync(bytes);
  for (const [name, change] of Object.entries(changes)) {
    files[name] = new TextEncoder().encode(typeof change === 'string' ? change : change(new TextDecoder().decode(files[name])));
  }
  return zipSync(files);
}

/**
 * Walk through a ZIP the way strict readers do: entries follow each other from
 * the first byte, then their directory, then its end, with nothing in between.
 * Most readers start from the end and never notice a gap; LibreOffice refuses
 * the file.
 */
export function zipEntries(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  if (view.getUint32(end, true) !== 0x06054b50) throw new Error('The file does not end with an end record');
  const start = view.getUint32(end + 16, true);
  if (start + view.getUint32(end + 12, true) !== end) throw new Error('The directory does not end where the end record starts');
  const names: string[] = [];
  let next = 0;
  for (let at = start; at < end;) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error(`No directory entry at ${at}`);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (view.getUint32(at + 42, true) !== next || view.getUint32(next, true) !== 0x04034b50) throw new Error(`${name} does not start at ${next}`);
    const hasDescriptor = (view.getUint16(at + 8, true) & 8) !== 0;
    next += 30 + nameLength + view.getUint32(at + 20, true) + (hasDescriptor ? 16 : 0);
    if (!hasDescriptor && view.getUint32(at + 16, true) !== view.getUint32(view.getUint32(at + 42, true) + 14, true)) throw new Error(`${name} has two checksums`);
    names.push(name);
    at += 46 + nameLength;
  }
  if (next !== start) throw new Error(`${start - next} bytes between the last entry and the directory`);
  if (names.length !== view.getUint16(end + 10, true) || new Set(names).size !== names.length) throw new Error('Entries are missing or doubled');
  return names;
}
