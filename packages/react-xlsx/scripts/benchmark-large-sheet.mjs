// Run: bun packages/react-xlsx/scripts/benchmark-large-sheet.mjs [rows] [columns]
// Dense numbers, 100k x 50 plus a header by default. Deliberately outside the unit suite.
import { readFileSync, writeFileSync } from 'node:fs';
import { workbookFromBlob } from '../src/loadWorkbook.ts';
import { saveXlsx, Workbook } from '../src/workbook/index.ts';
import { XlsxWorkbookDocument } from '../src/xlsxDocument.ts';

const report = (phase, start) => console.log(JSON.stringify({
  phase, seconds: Number(((performance.now() - start) / 1000).toFixed(2)),
  rssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2),
  heapMiB: Math.round(process.memoryUsage().heapUsed / 1024 ** 2),
  peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
}));

// --write file.xlsx and --read file.xlsx allow measuring opening in a fresh process.
const args = process.argv.slice(2);
const mode = args[0]?.startsWith('--') ? args.shift() : undefined;
const filename = mode && args.shift();
const [rows = 100_000, columns = 50] = args.map(Number);
let start = performance.now();
let blob;
if (mode === '--read') {
  blob = new Blob([readFileSync(filename)]);
} else {
  let wb = new Workbook();
  let ws = wb.addWorksheet('Dense');
  ws.addRow(Array.from({ length: columns }, (_, c) => `Column ${c + 1}`));
  for (let r = 0; r < rows; r++) ws.addRow(Array.from({ length: columns }, (_, c) => r * columns + c));
  report('generate', start);
  start = performance.now();
  blob = await saveXlsx(wb);
  console.log(JSON.stringify({ fileMiB: Number((blob.size / 1024 ** 2).toFixed(2)) }));
  report('write', start);
  if (mode === '--write') {
    writeFileSync(filename, new Uint8Array(await blob.arrayBuffer()));
    process.exit(0);
  }
  wb = null;
  ws = null;
  globalThis.Bun?.gc(true);
}
start = performance.now();
const parsed = await workbookFromBlob(blob);
report('parse', start);
start = performance.now();
const doc = new XlsxWorkbookDocument(parsed);
const state = doc.sheet('Dense');
report('map-document', start);
if (state.rows.length !== rows || state.columns.length !== columns || state.source.truncated || state.rows[rows - 1][state.columns[columns - 1].columnId] !== rows * columns - 1) {
  throw new Error('Dense worksheet did not load completely');
}
start = performance.now();
doc.setCellValues('Dense', [{ rowId: 0, columnId: 'A', value: -1 }]);
await doc.toBlob();
report('edit-and-save', start);
