import { Blob } from 'node:buffer';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Writes a file and reads it back. The Blob is Node's, as the one of happy-dom can't be streamed. */
export async function diskRoundTrip(blob: globalThis.Blob): Promise<globalThis.Blob> {
  const directory = await mkdtemp(join(tmpdir(), 'ogrid-streamed-'));
  try {
    const path = join(directory, 'workbook.xlsx');
    await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    return new Blob([await readFile(path)]) as globalThis.Blob;
  } finally { await rm(directory, { recursive: true, force: true }); }
}

