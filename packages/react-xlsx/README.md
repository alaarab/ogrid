# @alaarab/ogrid-react-xlsx

Show `.xlsx`, CSV or TSV files as an OGrid spreadsheet, edit a workbook and export `.xlsx`. Has its own fast Excel reader and writer, which you can also [use without React](#without-a-grid). The grid requires React and ReactDOM 18 or 19.

```bash
npm install @alaarab/ogrid-react-xlsx react react-dom
```

```tsx
import { XlsxWorkbookGrid } from '@alaarab/ogrid-react-xlsx';

export function WorkbookEditor({ file }: { file: Blob }) {
  return <XlsxWorkbookGrid blob={file} height={600} editable exportFileName="book.xlsx" />;
}
```

Styles, number formats, widths, row heights, merges, freeze panes, validation, conditional formatting and notes round-trip. The toolbar edits fonts, borders, fills, alignment, number formats and merges. Inserting and deleting rows and columns moves everything that refers to them: formulas, names, rules, tables, images, charts and pivot tables. The formulas of all sheets are calculated together, and typed text such as `15%`, `$12` or `3/4/2024` becomes what Excel makes of it. Undo works across the workbook. Images display over cells; charts show title placeholders and pivots show saved cells. Slicers, shapes, macros and links to other workbooks are kept. Sheet names, order and tab colors are preserved; this wrapper's tabs switch sheets rather than expose the general grid's tab-editing callbacks.

Blobs of at least 1 MiB without `onDocument` show their values while they load, with progress and Cancel. `streaming={true}` opts smaller files in; `streaming={false}` loads the whole formatted workbook first. **Enable editing** loads the full document; until then, export returns the original Blob byte for byte. Reading happens in short turns, so the page keeps responding without a worker.

For host-managed export, keep the document from `onDocument`:

```tsx
import { useRef } from 'react';
import { XlsxWorkbookGrid, type XlsxWorkbookDocument } from '@alaarab/ogrid-react-xlsx';

export function HostEditor({ file }: { file: Blob }) {
  const docRef = useRef<XlsxWorkbookDocument | null>(null);
  return (
    <>
      <button type="button" onClick={() => { void docRef.current?.download('book.xlsx'); }}>Save</button>
      <XlsxWorkbookGrid
        blob={file} height={600} editable
        onDocument={(doc) => { docRef.current = doc; }}
      />
    </>
  );
}
```

`onDocument` disables automatic streaming; explicit `streaming={true}` defers it until Enable editing. Documents expose `getValue` (what a cell shows, with formulas calculated), `setCellValues`, `applyStyle`, `mergeCells`, `setFreeze`, `setRowHeight`, `insertRows`, `deleteRows`, `insertColumns`, `deleteColumns`, `undo`, `redo`, `toWorkbook`, `toBlob` and `download`.

Other entry points: `XlsxGrid` for a parsed sheet; `workbookFromBlob` / `sheetToGridData` for parsing; `streamWorkbook` for chunk/progress callbacks and lazy document loading; `exportToXlsx`, `workbookFromGridData`, `saveXlsx` for export; `mount` for DOM hosts.

Limits worth knowing:

- Chart rendering, pivot authoring and media editing aren't implemented.
- The preview of a large file shows values and cached formula results. Editing needs the full workbook in memory. Default limits: 50 MiB input, 200 MiB unpacked, 1,048,576 rows, 1,000 columns and 5,100,000 cells per sheet. Configure `limits` and handle `onTruncated` as needed.
- XLSX rows without saved heights don't auto-fit wrap text.

## Without a grid

```ts
import { readXlsx, saveXlsx } from '@alaarab/ogrid-react-xlsx/workbook';

export async function addTotal(file: Blob): Promise<Blob> {
  const workbook = readXlsx(await file.arrayBuffer());
  const sheet = workbook.getWorksheet('Orders');
  sheet?.addRow(['Total', { formula: `SUM(B2:B${sheet.rowCount})` }]).eachCell((cell) => { cell.font = { bold: true }; });
  return saveXlsx(workbook);
}
```

The engine is 65 kB (minified and compressed) and runs in browsers, workers, Node.js and Bun. It also reads and writes large files bit by bit, and CSV. See [Excel files without a grid](https://alaarab.github.io/ogrid/docs/features/workbook-engine), also for how it differs from ExcelJS.

## Bundling

Lazy-load the route that imports this package to keep it out of the initial app bundle. For no-bundler hosts, use `@alaarab/ogrid-react-xlsx-browser`.

See [XLSX API, fidelity and measured large-file limits](https://alaarab.github.io/ogrid/docs/features/xlsx-import) and [formulas/spills](https://alaarab.github.io/ogrid/docs/features/formulas). MIT licensed.
