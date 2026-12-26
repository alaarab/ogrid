# Changelog

All notable changes to OGrid will be documented in this file.

## [Unreleased]

### Breaking changes

**Excel files** (`@alaarab/ogrid-react-xlsx`). There is a new Excel engine. `XlsxWorkbookGrid`, `XlsxGrid` and `mount()` work as before when you give them a `blob`. The [upgrade table](https://alaarab.github.io/ogrid/docs/features/xlsx-import#upgrading-from-version-2) lists what to change otherwise.

- Workbooks are the package's own `Workbook` instead of `ExcelJS.Workbook`, in `workbook` props, `workbookFromBlob`, `workbookFromGridData`, `sheetToGridData`, `XlsxWorkbookDocument` and the rest. The two have the same model of worksheets, rows and cells; cell styles are read-only values that you replace rather than change in place.
- `xlsxBlobFromWorkbook` is now `saveXlsx`. `XlsxWorkbookDocument.toWorkbook()` is no longer async.
- `streamOptions` with `workerFactory`, `chunkSize` and `maxSharedStringsBytes` is gone, and so is `xlsxWorker.js` in the browser bundle: reading a file needs no worker. `streamWorkbook` calls `onChunk({ sheet, rows })`.
- `sheetToGridData` gives validation rules as `dataValidations` only. `formatting.listValidations` and the dropdown editors it put on columns are gone. `parseTruncated` is gone too, because the full size is always known.
- Numbers, amounts, percentages, dates, times, `TRUE`/`FALSE` and errors in CSV and TSV files become values instead of text, and text such as `=> see below` is no longer taken for a formula when it is saved. Dates such as `3/4/2024` stay text; `readCsv(file, { dateOrder: 'dmy' })` reads them.
- Hidden sheets have no tab.
- Rows have the numbers they have in Excel, also when row 1 became the column names. Formulas and rules from `sheetToGridData` count from row 1 of the sheet: pass its `firstRowNumber` to `OGrid` and `exportToXlsx`. The layouts of `conditionalFormatsOf`, `readDataValidations` and `writeDataValidations` take `firstRowNumber` instead of `headerPromoted`.
- `XlsxWorkbookDocument` calculates formulas itself. `document.getValue(sheetName, rowId, columnId)` and `document.formulaEngine(sheetName)` replace `formulaResults`, `recordFormulaResults`, `formulaDataAccessor` and `sheetAccessors`.
- `validationSourceResolver` takes what `document.formulaEngine(sheetName)` returns.
- `readSelection` is gone. A `FormatToolbar` of your own takes a `selection` instead of `getSelection`: create a `SelectionStore` and pass its `set` to the grid as `onCellSelectionChange`.

**Grid**

- Cells copied within the page are pasted with the value they have instead of the text they show. A `valueParser` then gets `79000` rather than `$79,000`, and the value itself as `sourceValue`. A parser that only reads what the column shows, such as `15%` for 0.15, gets that. A copied blank cell clears the cell it is pasted on.
- Formulas follow cells that are cut and pasted or dragged elsewhere, and a moved formula keeps what it refers to; its references used to shift, as if it was copied.
- Date columns keep the kind of value a cell has: an edited `Date` stays a `Date` and a timestamp a number. Edits used to give `YYYY-MM-DD` text for all.
- Date columns reject text that is no date, such as `Item 5`, which the browser read as a day in 2001.
- Right-clicking a cell outside the selection selects that cell.
- Clicking away from the formula bar enters what was typed, as it does for cell editors.
- Closing a popover editor without a change no longer runs the column's `valueParser` or replaces a formula.
- `getColumnState()` always has the order, widths, filters and pinned columns, so that applying it clears what was set since. When nothing is sorted it has `sortModel: []` and no `sort`.
- Virtual rows that aren't measured are exactly `rowHeight` high, and taller content is cut off.
- `validationSheet` is now `sheetName`, with the name only. `firstRowNumber` says how many rows are above the data.
- The filled parts of the date, time and tags editors use `--ogrid-primary` and `--ogrid-primary-fg` instead of `--ogrid-accent`. Their hours and minutes are lists of options (role `option`) instead of buttons.
- Multi-select filters on date columns have days as values (`2024-03-04`, in UTC) and one option for each day. Saved filters with other date text still work.
- `deriveFilterOptionsFromData` (`@alaarab/ogrid-core`) returns `{ value, label }` options where a cell shows something other than its value.
- The status bar of a grid shows the number of rows, as documented. Pass `suppressRowCount: true` in `statusBar` to hide it.
- Removed the column settings `optionsSource`, `yearsCount` and `cellEditorPopup`, which did nothing, and the exports `Z_INDEX`, `ZIndexKey` and `CellDropEvent` (use `ICellDropEvent`).

**Headless hooks** (`@alaarab/ogrid-react`)

- `useGridFocus` handles keys as the grid does. With Shift, the active cell stays where it is and the other corner of the range moves. Enter and Tab go through a selection of several cells and stay in it. Text fields, menus and controls inside the grid keep their own keys. New options: `isEditing` pauses navigation while an editor is open, and `onEditorTab` commits the editor before Tab moves on.

**Formulas** (`@alaarab/ogrid-core/formula`)

- Grids load the formula engine when they need it, so formula cells are blank for a moment on the first grid with `formulas`. `await loadFormulaEngine()` before you show it avoids that. Tests that read calculated values need it too, or have to wait for them.
- `adjustFormulaReferences` takes options as its fourth argument: `{ strict: true }` instead of `true`.
- `createDetachedEvaluator` takes the name of the sheet as `sheet`. Its `rowOffset` and the `alias` of changes are gone.
- `COUNTA` counts formulas that come to empty text, and `ISBLANK` is `FALSE` for them, as in Excel.
- Removed `injectGlobalStyles` from `@alaarab/ogrid-core`. The grid has the animation around copied cells in its own markup.
- `parseTsvClipboard` (`@alaarab/ogrid-core`) reads a line break alone as one blank cell, not as nothing.

### Added

- `XlsxStreamWriter.abort(reason)` cancels a streaming Excel export.
- **288 more Excel functions**, such as `NORM.DIST`, `PRICE`, `HEX2DEC`, `TAKE`, `DSUM` and `REGEXEXTRACT`. They are a separate download: import `excelFunctions` from `@alaarab/ogrid-core/formula/excel-functions` and pass it as `customFunctions` (engine) or `formulaFunctions` (grid). Excel grids load them by themselves. `TRUE()`, `FALSE()`, `NA()`, `UNICHAR` and `UNICODE` are built in.
- **More of Excel's formula language**: whole columns and rows (`SUM(A:A)`), array constants (`{1,2;3,4}`), several sheets at once (`SUM(Jan:Mar!B2)`), unions, intersections, `A1:INDEX(…)`, and sheet names in any case. Names can stand for values and formulas and use letters of any language.
- **Formulas across the sheets of a workbook** (`@alaarab/ogrid-react-xlsx`): a change on one sheet updates formulas on all others, also on sheets nobody opened. Tables (`Sales[Net]`, `[@Net]`), names of a single sheet and iterative calculation work as well.
- **One `FormulaEngine` for several sheets** (`@alaarab/ogrid-core/formula`): formulas belong to a registered sheet, tables and circular calculation are options, and known results can be taken over. Show a sheet of it with the new `formulaEngine` prop. See [the guide](https://alaarab.github.io/ogrid/docs/features/formulas#one-engine-for-several-sheets).
- **Typing as in Excel** (`@alaarab/ogrid-react-xlsx`): `15%`, `$12`, `1 1/2`, `9:30` and `3/4/2024` become values with the number format that fits, `'007` stays text, and percent cells are edited as percentages. The new `dateOrder` prop says whether the month or the day comes first, in CSV files too.
- **Room to type** (`@alaarab/ogrid-react-xlsx`): editable sheets have blank rows and columns after the data, and a paste gets the ones it needs. They are only saved once they have something in them. Empty sheets can be edited too.
- Copied, filled and moved cells take their formatting along (`@alaarab/ogrid-react-xlsx`). Formulas on every sheet, names, rules and charts follow moved cells, and so do notes.
- `onCellsCopied` and `onCellsMoved` tell which cells came from where, to take along what else your cells have. `onPasteOverflow` lets you add rows and columns before a paste that goes past the end.
- `onCellSelectionChange`, and `getCellSelection()`, `setCellSelection()`, `getView()` and `setView()` on the grid API: which cells are selected, by row and column id, and the scroll position. Each sheet of a grid with `sheetDefs` keeps its own.
- **A paste goes on on the next pages** when it has more rows than the page. The rest was left out. One undo takes all of it back.
- `editFormatter` on columns: the text that the editor and the formula bar start with, such as `15%` for 0.15.
- `firstRowNumber` and `sheetName` tell formulas where the data is when row 1 has the column names, and what the sheet is called.
- `moreRanges` in conditional format rules, for one rule over several blocks of cells.
- `aria-describedby` on the grid points to a longer description.
- Right-to-left pages: pinned columns stay in place, and arrow keys, column resizing and column reordering follow the screen. With the Fluent grid, set `dir="rtl"` on `FluentProvider`.
- `getOverlayContainer` and `getPopoverContainer` (`@alaarab/ogrid-react`) tell where to mount an overlay of your own so that it shows above a dialog.
- Custom functions can say which arguments are one value (`oneValue`), so that they work on arrays, and have a `category`.
- MCP: `search_docs` takes a `category`, and `get_docs` accepts links to pages of the documentation.
- **`useRowEdits(setRows, getRowId)`**: an `onCellValueChanged` for rows in React state. It puts all cells of a paste, a fill or a cleared range in at once. With a `rows.map(…)` for each cell, clearing a column of 30,000 rows took 6.7 s; now it takes less than 0.1 s.
- **Our own Excel engine** (`@alaarab/ogrid-react-xlsx/workbook`): reads, changes and writes `.xlsx`, `.xlsm` and CSV files without a grid or React, in browsers, workers, Node.js and Bun. It covers what ExcelJS did, including reading and writing large files bit by bit. See [Excel files without a grid](https://alaarab.github.io/ogrid/docs/features/workbook-engine).
- `isImeKeyEvent` (`@alaarab/ogrid-core`): tells whether a key press belongs to an input method (Japanese, Chinese, Korean, ...). Use it in custom cell editors so the Enter that accepts a suggestion doesn't commit the cell.
- **Screen reader announcements** (`@alaarab/ogrid-react-radix`, `-react-fluent`): sorting, filtering, opening an editor, changing a value, pasting, paging and selecting rows are now read out, as the accessibility guide described. Translate or reword them with the new `announcements` prop, or pass `false` to turn them off.
- `dateToEditText` (`@alaarab/ogrid-core`): a date as text you can edit and parse again.
- **Formula functions take computed arrays**: `SUMPRODUCT`, `TEXTJOIN`, `INDEX`, `MATCH` and `XLOOKUP` accept expressions such as `=SUMPRODUCT((A1:A9="North")*B1:B9)`, not only ranges. `INDIRECT` reads other sheets (`"Sheet2!A1"`) and named ranges.
- `onError` also receives errors from data sources that load rows in windows (`getRows`).
- `loadFormulaEngine()` loads the formula engine before a grid needs it, and `@alaarab/ogrid-core/formula/engine` has the engine alone.

### Changed

- **Grids without formulas no longer download the formula engine**: 34 kB less, minified and compressed (`@alaarab/ogrid-react-radix` goes from 215 to 181 kB, `-react-fluent` from 255 to 221 kB). It used to be part of every grid.
- **Excel files open and save faster, with less memory** (`@alaarab/ogrid-react-xlsx`): ExcelJS is replaced by our own engine. A workbook of 100,000 × 50 numbers opens in 2.8 s instead of 12.8 s, the longest freeze while loading goes from 5 s to 0.3 s, and memory from 1.9 GB to 0.9 GB. The package is 349 kB instead of 516 kB with all dependencies (minified and compressed; 33 kB of rarer functions load when a workbook uses them), and installs `fflate` instead of ExcelJS, JSZip and saxes with everything they need.
- **Inserting and deleting rows and columns moves everything** (`@alaarab/ogrid-react-xlsx`): images, charts and their data ranges, pivot tables and their sources, tables, filters, print areas and sparklines now follow, as in Excel. They used to stay where they were. A name whose cells are all deleted becomes `#REF!` instead of disappearing. Formulas that name a table's columns, such as `SUM(Sales[Amount])`, follow when a column's header is changed or the column is deleted.
- **Importing one component no longer pulls in the whole grid** (`@alaarab/ogrid-react-radix`, `-react-fluent`): bundlers can now drop what you don't use. `PaginationControls` alone goes from 189 kB to 23 kB in Radix and from 229 kB to 32 kB in Fluent (minified and compressed, with all dependencies).
- **An edit recalculates only the formulas that read the changed cells**, not the whole sheet, and lookups in long lists use an index.
- **Touch**: a finger that scrolls the grid no longer selects the cell, row or column that it started on; a tap does. A drag from the cell that you tapped selects a range, a header can be dragged sideways with `columnReorder`, and names of narrow columns can be read next to their buttons.
- **The grid works while the find panel is open**: cells can be edited, and Escape in the grid closes the panel. All keys used to go to the panel.
- **A click on a cell while a formula is typed in the formula bar** adds its reference only where one fits, and replaces the one at the cursor. Column letters and row numbers add `C:C` and `4:6`. A finished formula is entered instead. The click used to add the reference to the end of it, as in `=A1*1.5B3`.
- Escape cancels filling, resizing and moving a column while the mouse button is down.
- Fluent: the color of the selection has enough contrast in dark themes.
- **Each sheet has its own undo history** in grids with `sheetDefs`, and keeps the formulas typed on it. A cut that is pasted on another sheet is a copy.
- **Spreadsheets** (`cellReferences`): Ctrl+End goes to the last cell with something in it, and Ctrl+A selects the filled part first.
- Numeric columns also read amounts such as `$5`, `(5)` for -5 and `15%` for 0.15.
- Filling goes into columns of another type when they have a `valueParser`. Codes such as `007` count up as `008`.
- `data` is optional, for grids that you fill with `setRowData`.
- Blanks sort together: `null`, empty text and values that are not a number.
- Text and numbers that don't fit a cell end in an ellipsis.
- MCP: `update_cell` edits the row that is displayed at `rowIndex`. Pass the grid's `getRowId` to `connectGridToBridge` to write through the grid API. `onCellUpdate` gets the displayed row as its fourth argument.
- MCP: An empty `sortModel` removes the sort. It used to bring back the default sort.
- **Grids with many rows update faster**. One changed row of 100,000 takes 10 ms instead of 38, also with `formulas` (68) and 15 ms with row dragging (113). With value filters on columns with many different values it took seconds: their lists are now made when a filter opens. The Filters panel of the side bar draws long lists as they are scrolled to.
- **Find is faster in large grids**: from 50,000 cells on, it searches after a short pause in typing, or at once with Enter, and a change of a few rows only searches those. `findMatches` takes the search before as its last argument.
- **Inserting and deleting rows and columns is faster in Excel files with many formulas** (`@alaarab/ogrid-react-xlsx`): only formulas that can come to something else are calculated again. `FormulaEngine.take` has a `shift` argument for this.
- The `options` of `HeaderFilterConfig` and of `ColumnHeaderFilter` can be a function that returns the list, and are one in headers without `filterable.options`.
- **Running totals recalculate faster**: 4,000 rows of `=SUM($A$1:A2)`-style formulas take about 1.1 s instead of 5.7 s.
- **Clearing the sort restores the order of your data**: rows used to stay in the last sorted order.
- **Clicking outside a popover editor keeps what you picked** (date, time, color, slider, tags and your own editors), as it does for the text editor. Escape still discards it.
- **Clearer names for screen readers**: a header is announced by its column name alone, without its filter, menu and resize buttons; the grid, cell editors and filter boxes have names; and a filter button says when its filter is active (`Filter Status, active`). Tests that look these up by label may need a role as well, for example `getByRole('checkbox', { name: 'Status' })`.
- **Formulas that find their cells by calculating**: totals can name their own cell, as in `=SUM(B1:OFFSET(B4,-1,0))` in B4 or `=SUM(C$1:INDEX(C:C,ROW()-1))`. They showed `#CIRC!`. `A2:INDEX(C:C,9)` is up to date when a cell in between changes, and what `INDIRECT` or `OFFSET` leads to no longer depends on the order of the formulas.
- `INDIRECT` and `OFFSET` with an array give one result for each reference inside `SUMIF`, `COUNTIF`, `SUBTOTAL`, `N` and similar functions, as in Excel. So `=SUMPRODUCT(SUMIF(INDIRECT("'"&Sheets&"'!A1:A9"),"x",INDIRECT("'"&Sheets&"'!B1:B9")))` adds up all sheets instead of the first. Elsewhere such an array is `#VALUE!`.
- `ISREF(INDIRECT("'Name'!A1"))` is `FALSE` when there is no such sheet, and `=SUM(Jan:Mar!B2)` follows sheets that are added or removed later.
- `TEXTSPLIT`, `TEXTBEFORE` and `TEXTAFTER` take several delimiters (`{"-","_"}`). They used the first one only.
- Thousands of formulas that spill load 14 times faster or more: 10,000 take 0.4 s instead of 5.8 s.
- Formula suggestions know names such as `Umsätze`, and the argument hint is right after `Sales[[#Totals],[Net]]`.
- Number formats write zeros after the 15 digits that Excel has: 0.1 with 20 decimals ends in zeros and no longer in `555`.
- `OFFSET` without a height and width returns a block as large as its reference, as in Excel, so `=SUM(OFFSET(B1:B2,2,0))` adds two cells instead of one.

### Fixed

- When `clipboardFormatter` hides a value with `''`, cutting leaves that cell in place. Its destination stays unchanged unless the same cut moves the destination's own value elsewhere. Overlapping cuts also protect the chain of cells that would overwrite a hidden value.
- `clipboardFormatter` replacements apply to formulas in plain text, HTML and Paste Values. Returning the formula itself keeps the usual formula and result handling.
- Dragging a range elsewhere does nothing when one of its cells can't be cleared, instead of overwriting the destination and keeping the original.
- A validation list that points outside the sheet is empty instead of freezing the page.
- Numeric columns keep large `bigint` values exact when cutting and pasting. Sorting and number filters compare large integers supplied as `bigint` or decimal text exactly, including average filters on whole numbers.
- A pasted date is a copy, so changing it in place no longer changes the cell it came from.
- Typed dates that don't exist, such as `2026-02-30T10:00:00Z`, are refused instead of becoming a day in March.
- Changing the array of events passed to or returned by `UndoRedoStack` no longer changes the history.
- Formulas follow a range that is cut and pasted or dragged only when every cell of it moved. When a destination refused its cell, `=SUM(A1:A3)` could point at the wrong cells.
- `CUMIPMT` and `CUMPRINC` give `#NUM!` for periods too large to count instead of calculating forever.
- `LOOKUP` with fewer results than values is recalculated when a cell past the end of the results changes.
- Filtering rows also recalculates formulas that reach a `SUBTOTAL` through `INDIRECT` or `OFFSET`.
- A validation formula that goes through another sheet sees the proposed value instead of the current one.
- `XLOOKUP` with bounded ranges of different lengths gives `#VALUE!`, as in Excel.
- Defining or changing a name keeps the saved results of formulas that OGrid can't calculate.
- A paste, fill or edit of several cells that waits for an answer to a validation warning is dropped when the rows, columns or values it was about changed meanwhile. An edit of one cell follows its row, also after a sort, unless the cell got another value.
- A cut is only moved when the clipboard still holds it. Copying the same text in another grid used to clear the cut cells.
- Pasting from the menu does nothing when the selection, the sort order, the page or the columns changed while the browser asked for the clipboard.
- A paste that goes on over the next page skips the cells covered by a merge there.
- Pasting over a selection of a million rows of which few are loaded no longer freezes the page.
- An editor that commits late, a menu paste and a validation dialog no longer reach another record, page, sheet or data source than the one they were opened on.
- Undoing a deleted row puts it back where it was, also after rows were dragged or sorted again. Each sheet keeps its own row order.
- While the next server page loads, the old rows keep their own formulas. Changing the source and the page together loads once.
- **While another server page loads**, the previous rows stay visible and read-only. You can still select them with the keyboard or grid API and copy them. Pointer selection resumes when loading finishes.
- **Data source classes** (`dataSource={new MySource(url)}`) are told apart by the object. Two instances with the same visible fields counted as one, and the grid kept the rows of the first.
- An editor that answers late, after it was closed or opened again, no longer writes into the cell.
- With row dragging on, inserting and deleting rows moves formulas and validation with the right rows, also on undo.
- Dragging or double-clicking the fill handle leaves the hidden cells of a merge alone, as Ctrl+D did.
- Lazy sources keep the row being edited while you scroll far away, and formulas keep their rows when row or cell dragging is on.
- Enter in an empty rich select list does nothing instead of choosing an undefined value.
- **Excel sheets** (`@alaarab/ogrid-react-xlsx`): formulas see every row and column of a CSV opened with a limit. Data validation outside the displayed part survives edits, undo and export. Formulas that name their own sheet move with the rest when a header row is added. Shared formulas can be written after their first row has been streamed. Long editing sessions no longer keep every structural change in memory, and charts, pivot tables and controls keep following them.
- **MCP bridge** (`@alaarab/ogrid-mcp`): a cell edit that waited while the grid was sorted or filtered is refused instead of changing another record. Grids that supply `getRowId` are protected.
- **Excel workbook model** (`@alaarab/ogrid-react-xlsx`): inserting or deleting rows in a CSV opened with a row or column limit no longer mixes up the part that was not loaded. Editing a table keeps the links, notes, comment threads and cell metadata of its rows. Writing a whole row or column no longer overwrites a merged block. Deleting the cell that owns an array formula clears its results. What-if tables follow inserted and deleted rows, and a duplicated formula is calculated again. A row number outside Excel's range is refused at once.
- **Another data source**: switching sources clears the grid's undo history, unfinished edits, pending cuts, selected rows and formulas typed into it, on every sheet. An undo could write a value of the previous source into the next one when both use the same row ids. Changing pages or refreshing keeps them.
- **Another sheet**: a paste that waits for the clipboard or for more rows, and a validation prompt, end when you leave the sheet. They could write into the next one.
- Notes and validation rules that the grid keeps itself stay on their own sheet.
- Pasting a cut keeps a source cell that changed since the cut. Formulas follow a cut cell only when the source can be cleared or the paste replaces it.
- Pasting past the end of a page checks validation rules for formulas, and skips cells filled by a formula on the next page.
- Pasting an image or a file no longer repeats an earlier copy.
- Paste values only keeps text that starts with `=` as text in workbooks.
- Replace all skips cells covered by merges on other pages.
- A bulk edit shows one Stop alert with the number of rejected cells instead of one for each, and **Cancel remaining** ends the other warnings.
- Validation with a list of fixed values also works while formulas load, or when they can't.
- A validation dialog that can't be loaded leaves the grid open with a Cancel button. The grid also stays usable without the files for dragging or prompts.
- Column text filters follow changes to value formatters and date formats.
- Top and bottom N and above and below average filters use the whole column after rows are added or removed.
- Sorting in a worker settles when a grid gets the same hidden row ids in a new array on each render.
- A value in the data that replaces a formula clears the old calculation, also when the columns changed or a row position is used again.
- `INDIRECT` keeps Excel's saved results of functions the grid can't calculate.
- Grids that load rows as you scroll use the latest functions of their data source, copy only loaded rows, finish a cut while other rows are still loading, and don't show deleted rows again when the source grows.
- With `useGridFocus`, Tab in an editor moves focus to the next cell and can leave the grid at either end of a row.
- Copying a cell no longer keeps a closed workbook in memory.
- **Excel files**: read-only workbooks with a toolbar can't be changed, and can still be exported.
- Excel files: redo restores edits on sheets first opened after rows or columns were added or removed.
- Excel files: changing the date entry order keeps unsaved edits and undo history.
- Excel files: text such as `#N/A` that was typed as text stays text in formulas and exported cells.
- Excel files: saving a CSV or TSV file as Excel keeps the rows and columns beyond the load limits.
- Excel files: a damaged part of a file is reported instead of importing changed values.
- `XlsxStreamWriter` writes rows added since the last flush when it moves to another sheet, works with streams without a buffer, and releases the stream when done. After a failed write it keeps reporting the first error instead of finishing a corrupt file.
- MCP bridge: a request that hangs no longer blocks the ones after it, commands that have expired don't run, and a tab that takes over a grid doesn't get the commands meant for the other one.
- **Virtual rows in a page without a height**: the grid is as high as the window at most, and draws only the rows in view. It drew all of them, and 100,000 rows made the page hang. The CSS variable `--ogrid-virtual-scroll-max-height` sets another limit.
- Fluent: a screen reader finds the page again after the column chooser, a popover editor, a note or the validation dialog closed in a grid without filters. It stayed hidden.
- Fluent: in a modal `<dialog>` or a frame, a filter that is used as soon as it opens no longer closes, and what is typed right away isn't lost.
- A cell with a circular reference stays `#CIRC!` when `INDIRECT` or `OFFSET` leads to it.
- Grids with virtual rows draw their first rows on a server and in jsdom, where nothing has a height. They were empty there, also editable Excel sheets in your own tests.
- Adding or removing a column no longer crashes a sorted or filtered grid with `formulas`, or sorts it by another column.
- The status bar and the lists of value filters use the results of formulas, and leave out cells hidden under a merged cell.
- **Borders of selected, copied and dragged ranges** are in the right place over frozen rows and pinned columns, on right-to-left pages, and for ranges that go beyond the rows on screen with virtual scrolling. Frozen rows are no longer see-through.
- A wide grid scrolls inside a flex or CSS grid layout. It made the page as wide as all of its columns.
- Letters typed right after Ctrl+F or Shift+F2 are no longer lost while the find panel or the note editor loads.
- Text on a fill without a text color of its own can be read in dark themes, in conditional formats and Excel files.
- What was picked in a popover editor is kept when another cell is clicked.
- A paste that waits for `onPasteOverflow` goes where it was started, and ends when another sheet is shown.
- Date columns are copied as the text that they show.
- Tab in a menu closes it and goes on from the cell or button that opened it.
- Screen readers get the number that a row shows, also on later pages, and a name for the column of row numbers.
- The slider in a Fluent grid takes numbers from the keyboard as soon as it opens.
- A grid sorted by a formula column starts in the right order in React's StrictMode.
- Undo after typing over a formula gives back the value that the data had. It wrote the text of the formula into the data.
- An open editor closes when the app shows another sheet. Its text could end up in that sheet.
- A cut empties its cells also when they are on another page, filtered away or in a hidden column by the time of the paste.
- Each sheet has its own hidden columns with `defaultColumnVisibility` and `onColumnVisibilityChange` too.
- Undo puts a deleted column back in its column group, and in its place in a reordered grid.
- The toolbar of an Excel grid formats all selected cells (`@alaarab/ogrid-react-xlsx`). It left out the rows that weren't on screen.
- An Excel grid stays where it was when rows or columns are inserted or deleted, keeps the active cell, and Ctrl+Z works right after. Each sheet comes back with its selection and scroll position.
- **Formula results match Excel's**: of the 30,758 formulas in the test files of Apache POI, 30,673 now give the result that Excel saved. What changed are the details of rounding, dates, text in calculations, criteria, lookups in unsorted lists, circular references and spills, and of functions such as `VALUE`, `INDIRECT`, `ROUND` and `TEXTJOIN`.
- **Plain formulas in Excel files take one cell of a range where Excel does** (`@alaarab/ogrid-react-xlsx`), shown with an `@`. They used to spill. `LET` and `[@Net]` are saved so that Excel can read them.
- **Cells look as in Excel** (`@alaarab/ogrid-react-xlsx`): theme colors have the right tint, empty cells take the style of their row or column, and values are aligned by what they are, also in columns of `TRUE` and `FALSE`. Workbooks that count days from 1904 show the right dates, and "above average" rules know equal values and standard deviations.
- Cells far away that only have a style no longer make a sheet that large (`@alaarab/ogrid-react-xlsx`), and Merge is off where the selection can't be merged.
- Rows and columns can be inserted in files from LibreOffice, and workbooks with an Excel 5 macro sheet open (`@alaarab/ogrid-react-xlsx`).
- `SUBTOTAL` leaves out rows that a filter hides: the grid's column filters and quick filter, and filters in an Excel file. An Excel file is saved with the results without the grid's filters.
- **CSV files** (`@alaarab/ogrid-react-xlsx`): numbers with many decimals (`0.30000000000000004`) are numbers, and a title above the table no longer hides what separates the columns. With `formatted`, `writeCsv` puts no apostrophe before negative amounts. Times are written as `09:30:00`, counted hours as `30:15:00`, and a merged block has its value once.
- Amounts in Excel's own currency and accounting formats have their `$` and brackets (`@alaarab/ogrid-react-xlsx`). They looked like plain numbers.
- Undoing an inserted or deleted row or column keeps column widths, row heights and frozen panes that were set after it (`@alaarab/ogrid-react-xlsx`).
- A sheet whose first row has formulas without saved results, as openpyxl writes them, shows that row as data (`@alaarab/ogrid-react-xlsx`).
- Renaming or removing a sheet updates formulas that use the sheet's own names (`=Data!Rate`), and `row.splice` takes notes and links along (`@alaarab/ogrid-react-xlsx/workbook`).
- Text that starts with `=` can be typed as `'=1+1` (`@alaarab/ogrid-react-xlsx`), and such text in a file no longer becomes a formula when it is edited or copied.
- `LET` shows up in the suggestions of the formula bar, with its arguments.
- What is typed in the formula bar stays with its record when rows are added, removed or sorted meanwhile, and is dropped when its row or sheet is gone. It could end up in another record.
- Dates copied from a column with a `dateFormat` such as `DD/MM/YYYY` keep their day and month when they are pasted in another tab or grid.
- The lists of multi-select filters show the text of the cells: formatted dates, amounts and other values.
- Rows that the app deletes leave the row selection. They stayed in `selectedRowIds` and in the number of selected rows.
- Data sources get no `sort` when nothing is sorted. They got `{ field: '' }`.
- A grid with `getRowCount` and `getRows` shows that it is loading at first, and its empty state when nothing matches.
- `workerSort` with `columns` made in the render no longer renders without end.
- `exportToCsv` puts no apostrophe before negative amounts and percentages such as `-$1,234.50`.
- `useCellClipboard`: a cut empties its cells also when they are on another page by the time of the paste.
- The Filters panel of the side bar leaves out columns with a `number` or `condition` filter. It showed their names without a control.
- The active cell of a selected range keeps the color of a conditional format.
- **Sticky headers with several rows** (column groups, column letters) no longer cover each other when the grid is scrolled.
- **Menus, dropdowns, filters, notes and editors work in modal dialogs**, and scroll when they are taller than the screen.
- Dates in text without a time zone, such as `3/10/2026` or `2026-03-10T23:30:00`, show, sort and filter as the same day everywhere. They were a day off for people in some time zones.
- The date picker opens on the day that the grid shows, also for timestamps and for text with an offset such as `+02:00`.
- Escape in a menu, a cell editor or a text box of the grid no longer closes a dialog around the grid as well, with Radix UI and similar libraries.
- Rows can be resized by touch from the lower part of the handle too.
- The active sheet tab scrolls into view.
- Screen readers no longer find buttons inside the slider of the rating editor.
- Names of column groups stay over their pinned columns when the grid scrolls sideways.
- Grids work in a shadow root, and in an iframe or popup window that they are rendered into from another page: focus, dragging, resizing, menus and dropdowns. Menus open inside the shadow root, where its styles are. See [Shadow roots, iframes and right-to-left](https://alaarab.github.io/ogrid/docs/guides/embedding).
- The active cell no longer ends up behind pinned columns, or out of view in virtual grids whose content is taller than `rowHeight`.
- When the data changes from outside, the selection stays on its records, and an editor closes when its cell is gone or can't be edited any more.
- A row inserted in a sorted grid shows next to the row that was clicked. Deleted rows leave the row selection, and undo brings them back to it.
- Enter or Tab in a select editor no longer writes the first option over a blank or unknown value.
- Date, time, color, slider, rating and tags editors: emptying the text box clears the cell, Enter without a change keeps the stored value, Apply saves the time shown for a blank cell, Enter on Clear in the rating clears it, and a tag that was typed but not added is saved on an outside click.
- Columns can be resized by touch, and the slider editor can be dragged by touch.
- Long option lists and tag suggestions scroll to the highlighted choice.
- The Menu key opens the grid's context menu.
- Cell editors have the column's name for screen readers, and text in the premium editors and the Radix filter's Clear button has enough contrast.
- Clear and Apply in a Fluent column filter return the focus to the filter button, and popover editors and notes in the Fluent grid take the focus when they open.
- All page buttons of the Fluent grid can be reached on a 320px wide screen.
- Grids with cell notes or a side bar no longer cause a hydration warning.
- Page styles for `button` no longer stretch the row checkboxes of the Radix grid.
- Pasted HTML tables keep their columns when cells are merged over several rows, and filling skips the hidden cells under a merged cell.
- Both UI packages export the types that their public props use, such as `ISheetDef`, `PageSize`, `SortModel` and the formula types. `@alaarab/ogrid-react-xlsx/workbook` and `@alaarab/ogrid-core/number-format` have types under `moduleResolution: node`.
- MCP: Commands for unknown rows or columns fail instead of reporting success, and failed commands are marked as errors. `set_sort` keeps every sort level.
- MCP: `search_docs` returns nothing when nothing matches, finds pages for questions and shows the matching excerpt. Code samples with a title, such as the quick start, are found.
- MCP: The bridge client says in the console when the bridge refuses the grid's state, sends BigInt values as text and leaves out rows that are too large. The server says why the live tools are missing.
- **Files keep what the grid doesn't show** (`@alaarab/ogrid-react-xlsx`): slicers, sparklines, shapes, form controls, chart sheets, macros and links to other workbooks were lost when a workbook was saved. They are now kept (a workbook with macros downloads as `.xlsm`), and sheets nobody edited are copied as they were.
- Formula results of `0`, `FALSE` and empty text no longer get lost when a workbook is saved.
- **`TEXT` knows all of Excel's formats**: `.00`, scaling commas (`0.0,,"M"`), `General`, `@`, `[h]:mm`, phone masks, `0.00E+00` and fractions (`# ?/?`) gave wrong text or `#VALUE!`. It now formats exactly as cells of an Excel file do, which also gained fractions, and `.00` no longer shows 5 as `.05` there. The formatter is available as `@alaarab/ogrid-core/number-format`.
- **Undo no longer keeps a copy of the workbook for every inserted or deleted row** (`@alaarab/ogrid-react-xlsx`): a workbook of 800,000 cells took another 77 MB each time. 40 insertions now take 470 MB instead of 3 GB, and more steps hardly add to that.
- **Array formulas entered with Ctrl+Shift+Enter fill their block of cells** (`@alaarab/ogrid-react-xlsx`): `{=SUM(A1:A9)}` entered for B1:B3 showed its value in B1 only, and one entered for a single cell spilled into others. Custom data accessors can describe such a block with `getFixedArray`.
- **Cells stay under their headers with column virtualization** (`virtualScroll.columns`): after a horizontal scroll, body cells were shown under the wrong column headers. Skipped columns now keep their place in the table, including between pinned columns. Scrolled past the last unpinned column, the grid renders the last few columns instead of all of them.
- **Typing with an input method** (`@alaarab/ogrid-react`, `-react-inputs`): the Enter that accepts a suggestion no longer commits or closes the cell editor, formula bar, name box, sheet name, filter, note, find box, date, time, color, slider or tags editor. Escape and the arrow keys stay with the suggestion list too.
- **Date picker showed the previous day west of UTC** (`@alaarab/ogrid-react-inputs`): a `Date` value now opens on the day the grid displays, in every time zone.
- **`<>` criteria match blanks and other types**: `COUNTIF`, `COUNTIFS`, `SUMIF`, `SUMIFS`, `AVERAGEIF`, `MAXIFS` and the like skipped blank cells and cells of another type, so `=COUNTIF(A1:A9,"<>apple")` counted too few. Results now match Excel.
- **Exported workbooks open again** (`@alaarab/ogrid-react-xlsx`): files whose validation rules carry Excel's revision ids (`xr:uid`) exported as files that could not be opened. Sheets that declare an XML namespace twice now open too.
- A validation rule over ten or more rows exports as one rule instead of several.
- Editing a cell of a shared formula no longer changes text or sheet names in the neighboring formulas that look like references (`"Q1 2024"` became `"Q2 2024"`).
- Ticking a row checkbox repaints only that row when the app holds the selection (`selectedRows`).
- **Dates work in formulas**: cells holding a `Date` now count as numbers in `SUM`, `MIN`, `MAX`, `AVERAGE`, `MEDIAN`, `VLOOKUP`, `MATCH`, `ISNUMBER`, `XNPV` and similar functions, as in Excel. They used to be skipped.
- **Defined names survive saving** (`@alaarab/ogrid-react-xlsx`): constants (`TaxRate`), formulas, whole columns, names scoped to one sheet and print areas were dropped or changed when a workbook was saved. They are now written back as they were, and follow inserted and deleted rows and columns. Names that point into another workbook are kept, with the link.
- **Date cells keep their time and stay dates** (`@alaarab/ogrid-react-xlsx`): editing or copying a date cell turned it into text or dropped its time. Numbers typed into cells formatted as text stay text.
- **Row dragging without storing the order** (`rowDragging`): a dropped row jumped back when the app didn't keep the new order itself. It now stays until the app reorders its data. Moving a row with the keyboard keeps the active cell on that row, so it can be moved again.
- **An open cell editor keeps its text while you scroll** a virtualized grid. The editor closes when its row is deleted.
- An error thrown directly by `fetchPage` or by `getRows` of a windowed data source reaches `onError` instead of crashing the grid.
- **The Fluent column chooser works from the keyboard** (`@alaarab/ogrid-react-fluent`): opening it moves focus into the dialog, Tab stays inside, and Escape returns focus to the button.
- **Moving or copying cells by dragging keeps their stored values** (`rangeMove`): it used the displayed text, so `1234.567` shown as `$1,234.57` lost its last digit and dates lost their time.
- Opening the date and time editor and closing it unchanged no longer shifts the value by the time zone (`@alaarab/ogrid-react-inputs`).
- Filling dates down keeps the time of day across daylight saving changes.
- Copying a formula that contains a line break pastes as one cell.
- `COUNT` skips error cells and `COUNTA` counts them and `TRUE`/`FALSE`, as in Excel. `LOG` is exact for whole powers (`=LOG(1000)` is 3). Breaking a circular reference recalculates the cells that depend on it.
- **Windowed data sources**: a block that returns fewer rows than asked for is no longer requested again and again, and `onFirstDataRendered` runs once the first row has loaded. Rows that the server adds after the last block load too.
- The active cell and selection move back inside the grid when rows or columns are removed.
- An open dropdown editor keeps its highlighted option when the grid renders again.
- Find highlights work after server rendering.
- Editing one cell repaints one row with `rowDragging`, `rangeMove`, `cellReferences` or validation editing turned on, instead of every row.
- **Windows High Contrast**: focus, the selection border, the fill handle and drop indicators use the system highlight color.
- **Conditional formats over several ranges** (`@alaarab/ogrid-react-xlsx`) count as one rule, and their formula counts from the upper left cell, as in Excel. Links whose text has formatting show their text, and an invalid date saves as an empty cell instead of failing the export.
- **MCP server** (`@alaarab/ogrid-mcp`): documentation pages keep their code samples, a command's result is reported even when the grid reconnects while it runs, and requests from other websites are refused even without an `Origin` header.

### Docs

- Fixed about 20 code samples that didn't compile or used props and methods that don't exist, and corrected props tables, browser versions and install commands. CI now typechecks the samples and tables.

## [2.21.4] - 2026-12-22

### Fixed

- The grid no longer collapses to an empty box on pages whose CSS sets `table { display: block }` (for example Docusaurus/Infima). This regressed in 2.21.3 and hid the grid on the docs homepage.

## [2.21.3] - 2026-12-12

### Fixed

- Restore keyboard focus to the active cell when a virtual row remounts.
- Show keyboard focus rings and handle native clipboard shortcuts on focused grid cells in Firefox without clipboard permission grants.
- Match the height of the row checkbox focus outline to data cell outlines in Radix and Fluent.
- **Rows no longer collapse in Firefox** (`@alaarab/ogrid-react`, `-react-radix`, `-react-fluent`): body cells were 1px tall so their content could use `height: 100%`. Chrome and Edge stretch that content to the row, but Firefox took 100% of 1px, so rows without a fixed height shrank and cut their text in half. The table now has a 1px height and body cells `height: 100%`, which fills each cell in Chrome, Edge and Firefox alike, including rows with a manual height.

## [2.21.2] - 2026-10-22

### Fixed

- **Middle-click auto-scroll ignores a 1px overflow** (`@alaarab/ogrid-react`): a content-sized grid whose rounding or borders left it 1px taller than its box took the pan itself and moved 1px; it now pans the page as intended.

## [2.21.1] - 2026-10-22

## [2.21.0] - 2026-10-22

### Added

- `isFullScreen` and `onFullScreenChange` let apps control and follow fullscreen. `isFullScreen` also works without the `fullScreen` toolbar button.
- `headerMenu`: a settings button in the top-right corner of the column header. Its menu has Columns (a searchable show/hide checklist), Full screen, Autosize all columns and Reset columns (default visibility, order and widths; `onColumnsReset` fires afterwards). It sits in its own narrow gutter beside the header, so it never covers a column, works from the keyboard, and in full screen adds a visible Exit full screen button. With it on, the toolbar's column chooser is left out unless `columnChooser` is set, so a grid with no other toolbar content shows no toolbar row.
- `headerMenuItems` and `columnMenuItems` add your own items to the corner menu and the column menus. Items can open nested submenus (`items`), be checkable (`checked`) or show a search box (`searchable`). The function form receives the built-in items, so it can hide or reorder them.
- Column menus (options button or right-click on a header) now offer Choose columns, and Full screen when fullscreen is on offer. Right-clicking a header opens its column menu.
- `fullScreenShortcut` (default `'f'`) toggles fullscreen while the grid has focus. It never fires during an edit, and a plain key gives way on an editable cell.
- `BaseGridMenu` and `IGridMenuItem` are exported for kits and apps that build their own menus.
- Quick filter: one search over the whole grid. `quickFilterBox` shows a search box at the start of the toolbar (debounced; Enter applies, Escape clears). A row is kept when every space-separated term appears in one of its visible columns, in the raw value or the displayed text, on top of the column filters. Keep the text yourself with `quickFilter` / `defaultQuickFilter` / `onQuickFilterChange`. Data sources receive it as `quickFilter` in `fetchPage`, `getRows` and `getRowCount` params. Also exported from core: `createQuickFilterPredicate`, `getQuickFilterTerms`, and a `processClientSideData` options argument.
- Example apps take `?quickFilter` (search box) and `?numberFilter` (number filter on Budget).
- Multi-select filter modes: a match select in the filter popover offers **Any of** (default), **None of** (exclude, "not in") and, on array columns, **All of**. The filter value carries it as `mode: 'any' | 'all' | 'none'` (left out for Any of, so saved filters are unchanged). New type `MultiSelectFilterMode`.
- Multi-select on array-valued columns: `filterable: { type: 'multiSelect', multiValue: true }` lists each array item as an option and matches rows item by item; an empty array is blank.
- Filter state helpers for URLs and storage: `serializeFilters`, `parseFilters` and `validateFilters`. Parsing never throws; malformed entries, unknown fields and (with `columns`) type mismatches are dropped and reported in `invalid`.
- `getQuickFilterText(row)`: extra per-row text the quick filter searches besides the visible columns (comments, hidden fields).
- Keyboard column reordering: with `columnReorder`, each column's header menu has **Move left** and **Move right**. They move the column one position past the next visible column, stay within its pin zone (disabled at the edge), and fire `onColumnOrderChange` like a drag does. Also exported from core: `moveColumnByStep`.

### Fixed

- Radix: custom cell editors (a `cellEditor` component, including the premium inputs) now open on a solid panel with a border, starting at the cell's left edge just below it. The panel had no background before, so the grid's text and badges showed through the editor, and it was centred on the cell, so a wide editor spread over the column to its left.
- Middle-click auto-scroll now works on a grid that is sized to its content, where the page does the scrolling. Since 2.19.3 a middle-click there showed the scroll indicator but moved nothing. Each direction now scrolls the grid if the grid can scroll that way, and otherwise the nearest scrollable container or the page. Where nothing can scroll, middle-click is left to the browser.
- The fullscreen grid's layer now comes from `--ogrid-z-fullscreen` (default `9999`) instead of a fixed inline `9999`, so apps can put their own dialogs and menus above it.
- Fullscreen now locks page scroll and puts the page's scroll position back on exit. Before, the page could get shorter behind the overlay and lose its scroll position.
- With a `max-height` on the grid, the toolbar, filter chip row and footer no longer shrink and clip their contents; the grid body takes the squeeze.
- The exit fullscreen icon no longer gets clipped: its strokes ran along the edge of the icon box and read as two squiggles. It is now the enter icon's arrows turned inward.
- The column drop indicator now lines up with the header edge when the grid is scrolled horizontally. It was drawn off by the scroll distance.

### Changed

- Packages are now published with npm Trusted Publishing (GitHub Actions OIDC) instead of a long-lived npm token. No code changes.

## [2.20.0] - 2026-10-13

### Added

- Saved column visibility: `defaultColumnVisibility`, `columnVisibility` and `onColumnVisibilityChange` store users' choices as a diff from each column's `defaultVisible` (`{ hidden, shown }`). Columns added in a later release appear by default for users who already saved choices, and their choices are kept, with no storage version to bump. Choices for columns that haven't loaded yet are kept too.
- With the model on, columns hidden to fit (`responsiveColumns` + `responsivePriority`) show as unchecked in the column chooser, leave a hidden column marker in the header with `allowHiding`, and stay on screen at any width once the user brings them back. They are never saved as hidden.
- `getColumnState()` returns `columnVisibility`, and `applyColumnState()` accepts it ahead of `visibleColumns`, with or without the model props. With the model on, `getColumnState().visibleColumns` includes columns hidden to fit.
- `columnVisibilityFromVisibleColumns()` converts a saved full visible set into the diff, once, when moving off `visibleColumns` storage. Also exported: `resolveColumnVisibility`, `updateColumnVisibility`, `getFitHiddenColumns`, `normalizeColumnVisibility`, `sameColumnVisibility`.

### Changed

- Middle-click auto-scroll speed now follows the pointer's distance from the origin, as in Excel and browsers: nothing moves within 12 px of the origin, then speed climbs with distance (slow for fine control near the origin, fast farther out) up to a cap of 2,400 px per second. It is timed per frame, so the speed is the same at 60 Hz and 144 Hz, and it moves along the pointer's direction, diagonals included. Slow speeds no longer stall on sub-pixel steps.

### Fixed

- **Clear All** in the column chooser and the side bar no longer leaves a grid with zero columns when no column is `required`; it keeps the first visible column.

### Docs

- New "Saved Column Visibility" page, plus the new props and `IGridColumnState.columnVisibility` in the API reference.

## [2.19.3] - 2026-10-12

### Fixed

- Middle-click auto-scroll works over grid cells again. Cells cancel `pointerdown`, so the browser never sent the `mousedown` the hook listened for; it now listens for pointer events. Holding the middle button and dragging also pans now, and releasing the button stops it, as in Excel.

## [2.19.2] - 2026-10-11

### Added

- `virtualScroll.measureRows`: measure rendered rows' real heights instead of assuming `rowHeight`. It defaults to on when a visible column has `renderCell` or `wrapText`, so mixed-height custom cells no longer make the scrollbar and `scrollToRow` drift. Set `false` when every row is exactly `rowHeight` tall.
- Large-grid benchmark (`npm run bench:large-grid`): 2,000 rows x 20 columns with custom renderers, editing and range selection, with render-count budgets per interaction. It can also measure a published release.

### Fixed

- A cell edit, paste, fill, undo, redo or range delete repainted every rendered row, because the data validation context (added in 2.19.0) was rebuilt on each data change even with no validation rules. Without rules it now stays stable, and only the changed rows repaint, as in 2.18. With 2,000 rendered rows, an edit commit went from 20,000 custom cell renders to 20.
- Numeric columns now right-align their content. The cell content is a flex row, so `text-align: right` had moved neither plain values nor a custom renderer's box: plain numbers sat at the left, and a two-line `renderCell` showed its first line right-aligned and its second line left. The whole content now sits at the right edge, lines right-aligned. A renderer that sets its own width or alignment is unaffected.
- Virtual scrolling no longer throws where `Element.scrollTo` is missing (jsdom) when it scrolls a row into view, and skips the scroll when the position is already right.

### Docs

- Performance: a "Large editable grids" section covering virtualization with custom renderers, stable columns, renderer memoization, what repaints every row, and alignment in mixed cells. Removed the claim that rows get `content-visibility: auto`; OGrid doesn't set it.

## [2.19.1] - 2026-10-09

### Changed

- Refreshed root and package READMEs for v2.19.0: verified feature/API coverage, install examples, package dependencies, workbook limits, documentation links and development workflows; regenerated minified + Brotli size measurements.

### Fixed

- Preserved the row generic on Radix and Fluent `OGrid` and the shared `createOGrid` factory through React's ref and memo wrappers. Explicit `<OGrid<T>>` usage and inference from row data now keep refs, row IDs and cell-change callbacks typed without consumer casts on React 17, 18 and 19.
- Removed README and XLSX generic workarounds and updated stale story props and metadata casts. Both kits now include their stories in typechecking.

## [2.19.0] - 2026-10-09

### Changed

- Polished Radix and Fluent spreadsheet surfaces in light and dark themes: validation dialogs and prompts, find/replace, notes, formula assistance, cell/column/sheet menus, condition filters, XLSX formatting and streaming controls, and drag feedback. Added consistent spacing, theme-aware contrast, focus rings, and reduced-motion styling without changing grid behavior or JavaScript loading boundaries. Modal-only styles load with the validation dialog.

### Fixed

- The XLSX formatting toolbar measures its controls and available space to stay on one row across container widths and fallback fonts. Lower-priority groups move into a keyboard-accessible More menu as needed, preserving font controls, undo/redo and Export longest.

- Column filter popovers stay within a 12px viewport margin while opening on small screens. Radix reserves space for entrance motion; Fluent caps the surface to available space and scrolls overflowing filter content.

- Mouse-opened cell, column and sheet menus use a subtle active-item highlight while keyboard navigation retains a visible focus ring. Condition filters place each operator beside its value with And/Or between the two rows, hiding the second value for `(none)`. The validation docs snippet matches the demo's 1–10 quantity rule and messages.

- Both React kits ship grid and popover styles in one `index.css` (also available at `styles/index.css`), while keeping JavaScript split. Modal styles travel with the lazy validation dialog and need no additional CSS import. Radix validation uses themed buttons, fields and a modal backdrop; input messages use themed, collision-aware portals so they clear invalid circles and grid clipping. Built docs and consumer examples now check computed styles in both themes and kits.

- Validation now checks paste, fill, and moves against their proposed values and formulas, including cleared cut sources and array/spill reads. Spill children appear in range-backed list dropdowns, and Find & Replace reports accepted and skipped writes after validation decisions.
- XLSX structural commands shift validation once with one undo step; named validation sources follow the edited workbook and undo. Prompt-only rules and suppressed dropdowns survive import, editing, worker handover, and export.
- Data validation displays a focused loading surface while its lazy dialog downloads. The docs demo controls use the shared styling.

### Added

- `@alaarab/ogrid-react-xlsx`: progressive XLSX value previews in a Web Worker
  for Blobs of at least 1 MiB (`streaming` opts smaller files in or disables
  it), with loading percentage, Cancel, bounded ZIP inflation and shared
  strings, and a cooperative fallback when Workers are unavailable.
  `streamWorkbook` exposes chunk/progress callbacks and lazy document loading;
  Enable editing prepares ExcelJS off-thread, then transfers rows and mapped
  data in bounded batches. Unedited export returns the original ZIP bytes;
  edited export retains existing ExcelJS round-trip fidelity. Streaming code
  and the self-contained worker ship as separate lazy assets; no-bundler
  consumers must copy every JS file from the browser package's `dist/`.
- `@alaarab/ogrid-react-xlsx`: editable row/column insertion and deletion in
  grid menus and `XlsxWorkbookDocument.insertRows`, `deleteRows`,
  `insertColumns`, `deleteColumns`. Structural edits shift local/cross-sheet
  formulas, defined range names, styles, merges, validations, conditional
  formatting, notes, hyperlinks, dimensions, hidden state and frozen panes.
  `onTruncated` reports visible mapping/CSV limits to hosts.
- XLSX grids display anchored images and chart title placeholders over cells,
  with scrolling, variable row heights and virtualization. Export from original
  file bytes preserves charts, mixed image/chart drawings, pivot tables and
  caches with remapped ZIP relationships/content types; pivot caches refresh
  on open in Excel. Media code loads on demand. Includes a live workbook demo
  and real XLSX edit/export fixtures.
- Dynamic array formulas with spill ownership, collision errors, automatic resize/clear, `A1#` references and `@` implicit intersection. Added UNIQUE, FILTER, SORT, SORTBY and RANDARRAY; SEQUENCE, TEXTSPLIT, TRANSPOSE and matrix outputs now preserve their arrays. Both React kits show a blue spill outline and read-only child formulas, and copy spilled values. XLSX import/export preserves array refs and cached output values; ExcelJS's legacy-array metadata limitation is documented.
- Drag and drop, opt-in per feature, in both kits. `rowDragging` adds a row
  handle (row numbers show automatically) and reorders rows; `onRowOrderChange`
  reports `{ rowIds, fromIndex, toIndex, data }`, the grid keeps the order
  itself without the callback, and Ctrl/Cmd+Shift+Up/Down moves selected rows
  from the keyboard. Row dragging is disabled while a sort is active. `rangeMove`
  moves the selected cell range by dragging its handle (Ctrl/Cmd copies) through
  the same value path as cut/paste (value parsers, formula-reference shifting,
  one undo step). `cellDrop` accepts HTML5 drops onto cells with target
  highlighting; `onCellDrop({ rowId, columnId, dataTransfer, files, text, event })`
  receives the drop, and without it dropped text is written through the edit
  path. Custom `renderCell` content can be a native drag source by marking it
  `data-ogrid-allow-drag`; the `useCellDragSource({ rowId, columnId, payload })`
  hook returns the props to spread. Core adds `moveRows`, `applyRowOrder`,
  `computeRowOrderChange`, `isRowMoveNoop`, `rowIndexById` and `moveCellRange`.
- Excel-style data validation across core, React, Radix, Fluent, and XLSX: all rule types, cell-level lists, input messages, stop/warning/information alerts, invalid-data circles, and a lazy range editor. XLSX validation edits are undoable and round-trip on export.

- Formula autocomplete and argument hints, in the cell editor and the formula
  bar, in both kits: typing a name after `=`, `(`, a comma or an operator lists
  matching functions (prefix matches first, then contains) and named ranges,
  with the highlighted function's signature and description; Up/Down move,
  Tab or Enter insert `NAME(`, click inserts, Escape closes. Inside a call a
  tooltip shows the signature with the current argument bold (nesting, strings
  and array constants tracked). Accessible combobox/listbox. Custom
  `formulaFunctions` are listed and can carry `description` and `signature`.
  Core (`@alaarab/ogrid-core/formula`): `getFunctionMetadata`, `listFunctions`
  (metadata for all built-ins), `getFormulaCaretContext`,
  `getFormulaCompletions`, `applyFormulaCompletion`, `getSignatureParts`,
  also on their own at `@alaarab/ogrid-core/formula/assist`. The React layer
  loads that module lazily (when a formula grid mounts), so grids without
  formulas don't ship the function descriptions.
  React: `useFormulaAssist`, `FormulaAssistContext`; kits export
  `FormulaAssistPopup`.
- Fill series like Excel: dragging the fill handle continues numbers (two or
  more follow their linear trend), dates (by day; two same-day dates step by
  month or year), weekday and month names and abbreviations, quarters (Q1..Q4)
  and text ending in a number ("Item 1" -> "Item 2"), in all four directions
  (up/left count backward). A single number still copies, and anything that is
  not a series is copied as before; formulas still shift their references.
  Holding Ctrl/Cmd at release flips copy and series. Headless `useFillHandle`
  does the same (`commitFill(event)` reads Ctrl/Cmd; `fillSeries: false` to
  always copy). Core exports `detectFillSeries`; `computeFillDragEdits` takes
  series options.
- Double-click the fill handle to fill down to the end of the adjacent data
  column (left, else right), like Excel. Headless: `useFillHandle().autoFillDown`;
  core: `computeAutoFillEndRow`.
- Paste repeats a copied block over a larger selection that is an exact
  multiple of it (a single value fills the whole selection), in `<OGrid>` and
  `useCellClipboard`. Core: `tilePastedRows`.
- Formulas copied inside the grid shift their relative references by the
  copy-to-paste offset when pasted (sheet coordinates, so sorting is handled).
  External text and cut-paste are unchanged.
- "Paste values only" in the cell context menu and Ctrl/Cmd+Shift+V: pastes
  the computed values of copied formulas and stores `=` text as text.
- Copy writes a `text/html` table (the displayed values) next to the TSV, so
  pasting into Excel, Google Sheets or a document keeps a table; paste reads
  `text/html` when there is no plain text. Core: `formatTsvAsHtmlTable`,
  `parseHtmlClipboard`, `htmlClipboardToTsv`.
- Hide and unhide rows and columns: `allowHiding` adds "Hide column" /
  "Unhide columns" to the column header menu, "Hide row(s)" / "Unhide rows"
  (and "Hide columns" for a whole-column or multi-column selection) to the
  cell context menu, and a clickable double-line marker in the header and the
  row numbers where hidden columns or rows sit. Columns hide through the
  existing `visibleColumns` / `onVisibleColumnsChange` state. Rows hide through
  new `hiddenRowIds` / `defaultHiddenRowIds` / `onHiddenRowIdsChange` props
  (hidden with or without `allowHiding`): hidden rows leave the display,
  navigation, copy, aggregations, counts and paging. Server-side they're
  dropped from each fetched page; windowed sources can't hide rows.
- `SUBTOTAL` codes 101-111 skip hidden rows. The formula engine reads
  visibility from an optional `IGridDataAccessor.isRowHidden(row)`.
- Sheet tabs: `onSheetRename` (double-click a tab or F2 to rename inline),
  `onSheetReorder` (drag tabs; receives the new id order), `onSheetDelete` and
  `onSheetColorChange`, plus a tab menu (right-click or Shift+F10) with Rename,
  Move left/right, Delete and tab colors. Each is opt-in by its callback.
- Core exports `computeHiddenGaps`, `hiddenKeysInSpan`, `hiddenKeysAround` and
  `getHidingMenuItems`; `@alaarab/ogrid-react` exports `SHEET_TAB_COLORS` and
  `moveSheetId`.

- Multi-level sort: click a header to sort by it, Shift+click another header
  (or **Add to sort** in its column menu) to add a tie-breaking level, and
  Shift+click a sorted column again to flip it, then remove it. A plain click
  goes back to a single sort. Sorted headers show a priority number when
  there is more than one level. New props `sortModel`, `onSortModelChange`
  and `defaultSortModel` (`ISortModelItem[]`, primary first); `sort` /
  `onSortChange` keep working and describe the primary level. Works with
  client sort (stable), custom `compare`, `workerSort`, and data sources:
  `fetchPage`, `getRows` and `getRowCount` receive `sortModel`.
  `getColumnState()` includes `sortModel` for multi-level sorts and
  `applyColumnState` accepts it. `useHeadlessGrid` adds `sortModel`,
  `setSortModel`, `sortPriority` and `toggleSort(id, { additive })`.
- Number and condition filters: `filterable: { type: 'number' }` (number
  operators) or `{ type: 'condition' }` (number, date or text operators from
  the column `type`). Operators: equals, does not equal, greater/less than (or
  equal), between, top/bottom N, above/below average, begins with, ends with,
  contains, does not contain, is blank, is not blank; up to two conditions
  joined with And/Or. The filter value is a serializable
  `{ type: 'condition', value: { kind, conditions, join } }` passed to data
  sources unchanged. Both kits' filter popovers include the editor, with the
  active-filter indicator and Clear.
- `@alaarab/ogrid-core` exports `computeNextSortModel`, `normalizeSortModel`,
  `CONDITION_OPERATORS`, `getConditionOperatorLabel`,
  `getConditionOperatorArity`, `resolveConditionFilterKind`,
  `normalizeConditionFilter` and `createConditionPredicate`;
  `processClientSideData` and `processClientSideDataAsync` accept a sort model
  in place of the sort field.
- Merged cells: `mergedCells?: IMergedCell[]` on `OGrid` and `DataGridTable`
  (`{ rowId, columnId, rowSpan?, colSpan? }`, spans counted over displayed rows
  and visible columns). The anchor renders across the block and covered cells
  are skipped. Like Excel, the active cell is the anchor, arrow keys and Tab
  move over the block as one cell, range selection grows to whole merges, copy
  writes the anchor value once (covered cells empty), paste fills only the
  anchor, and editing edits the anchor. A merge whose anchor isn't displayed is
  ignored; spans are clipped at the end of the page, at the pinned/unpinned
  column boundary and at the frozen-row boundary; under virtual scrolling the
  visible part of a block is drawn. Not applied to windowed data sources.
  `@alaarab/ogrid-core` exports `resolveMergedCells`, `expandRangeToMerges` and
  `isCoveredCell`.
- Conditional formatting: `conditionalFormats?: IConditionalFormatRule[]` on
  `OGrid`. Serializable Excel-style rules targeting `columnIds` (plus optional
  `rows` span or `rowFilter`): cell value comparisons, text, dates occurring,
  duplicate/unique values, top/bottom N or %, above/below average,
  blanks/errors, `formula` rules evaluated per cell by the formula engine
  (relative references shift, `$` stays), JS `predicate` rules, 2/3-color
  scales, data bars (gradient/solid, negative axis) and 3-icon sets. Rules
  apply by `priority` with per-property precedence and `stopIfTrue`.
  Statistics are computed once per data/rule change over the full data. Fills,
  scales, bars and borders paint under the selection tint and active-cell
  outline; text styles merge over the column `cellStyle`. Built-in palettes
  (`CONDITIONAL_FORMAT_STYLES`, `COLOR_SCALES`) follow the theme's new
  `--ogrid-cf-*` variables in dark mode. `DataGridTable` takes the computed
  `conditionalFormat` prop (from `useConditionalFormatting`);
  `@alaarab/ogrid-core` exports `createConditionalFormatter`,
  `conditionalFormatCellStyle`, `conditionalFormatTextStyle` and
  `FormulaEngine.createDetachedEvaluator`.
- `@alaarab/ogrid-react-xlsx`: sheets display their Excel conditional formats
  (`cellIs`, `containsText`/`beginsWith`/`endsWith`, blanks/errors,
  `timePeriod`, `top10`, `aboveAverage`, duplicate/unique values,
  `expression`, color scales, data bars, 3-icon sets); export writes the
  originals back unchanged. `conditionalFormatsOf` exposes the mapping.
- Frozen top rows: `frozenRows?: number` keeps the first N displayed rows
  sticky below the header while the body scrolls, with a divider under the last
  one (`--ogrid-frozen-divider`). Works with pinned columns (sticky on both
  axes) and virtual scrolling (frozen rows are always rendered); keyboard
  navigation scrolls rows out from under them.
- Cell notes (Excel-style comments): `cellNotes?: ICellNote[]`
  (`{ rowId, columnId, text, author?, createdAt? }`), `defaultCellNotes`,
  `onCellNotesChange`, `cellNotesEditable` and `cellNoteAuthor` on `OGrid`
  (`DataGridTable` takes `cellNotes`, `onCellNotesChange`, `cellNotesEditable`,
  `cellNoteAuthor`). Noted cells show a red corner triangle and open the note
  on hover or keyboard focus, in a Radix or Fluent popover; the cell's
  `aria-describedby` points at the note text. With editing on, the context
  menu has New/Edit/Delete note and Shift+F2 opens the editor; each change is
  one undo step. Notes follow their row through sort, filter and paging.
  Uncontrolled when `cellNotes` is omitted. `@alaarab/ogrid-core` exports
  `upsertCellNote`, `removeCellNote`, `setCellNote`, `indexCellNotes` and
  `getCellNoteMenuItems`; adapters can supply `renderCellNotePopover`.
- `@alaarab/ogrid-react-xlsx`: Excel notes load into the grid (`XlsxSheetState.notes`)
  and note edits are undoable and written back on export (`XlsxWorkbookDocument.setNotes`).
- 27 more formula functions, following Excel's argument coercion, criteria
  syntax and error values: `MAXIFS`, `MINIFS`, `SUBTOTAL`, `LOOKUP` (vector
  and array forms), `XMATCH`, `WEEKNUM`, `ISERR`, `LOG10`, `SIN`, `COS`,
  `TAN`, `ASIN`, `ACOS`, `ATAN`, `ATAN2`, `RADIANS`, `DEGREES`, `TEXTSPLIT`,
  `TEXTBEFORE`, `TEXTAFTER`, `SUMSQ`, `EVEN`, `ODD`, `NETWORKDAYS.INTL`,
  `CEILING.MATH`, `FLOOR.MATH` and `LET`. `LET` names bound to a range stay
  ranges, so `=LET(r, A1:A10, SUM(r))` works. Some behavior differs from
  Excel: `TEXTSPLIT` returns its first piece because formula cells don't spill,
  `SUBTOTAL` doesn't skip filtered-out rows, and `XMATCH`'s binary search
  modes run as a linear search. The formulas page lists the details.
- The formula AST has a new `NameNode` (`kind: 'name'`) for `LET` names.
  Exhaustive `switch` statements over `ASTNode` need a case for it.
- `@alaarab/ogrid-react-xlsx`: import → edit → export keeps the workbook's
  formatting. Cells render the file's fonts, fills, borders, alignment, wrap
  and number formats (currency, percent, dates, thousands separators,
  decimals, `[Red]` sections), resolving theme colors against the workbook
  theme. Column widths come from the sheet, frozen columns are pinned, hidden
  columns stay hidden, and a list validation covering a whole column becomes a
  dropdown editor.
- `XlsxWorkbookGrid` / `XlsxGrid` take `editable`, `toolbar` and
  `exportFileName`. The formatting toolbar applies bold, italic, underline,
  fill and font color, alignment, a number format and merge/unmerge to the
  selected range; edits and formatting share an undoable per-sheet history
  that survives sheet switches.
- `XlsxWorkbookDocument` (also passed to `onDocument`) holds the edited
  workbook and exports it with `toWorkbook()`, `toBlob()` or `download()`.
  Export keeps every sheet with its name, order and tab color, writes back
  only what changed (values, formulas with their latest result, styles merged
  into the original style, merges, column widths), and leaves everything else
  as read: validations, frozen panes, row heights, rich text, hyperlinks,
  comments, defined names, cross-sheet formulas. New formulas get Excel's
  `_xlfn.` prefix where needed.
- Exports: `formatWithNumFmt`, `styleToCss`, `applyStyleEdit`,
  `themePaletteOf`, `FormatToolbar`, and `sheetToGridData(...).formatting`
  (styles, widths, row heights, merges, frozen panes, list validations).
- Cell-level grid API: `getCellValue(rowId, columnId)` returns a cell's value
  (a formula cell's result), and `setCellValue(rowId, columnId, value)` writes
  through the edit path (`valueParser`, `onCellValueChanged`, undo history,
  `=` formulas). Works for rows on other pages.
- Structure editing: `insertRows(index, rows?)`, `deleteRows(rowIds)`,
  `insertColumn(index, column?)` and `deleteColumn(columnId)` on the grid API,
  reported through the new `onRowsChange` / `onColumnsChange` props
  (`IRowsChangeEvent`, `IColumnsChangeEvent`) with the complete new array.
  `createRow` builds blank rows. Each edit is one undo step, and with
  `formulas` on, formula cells and references shift like a spreadsheet's
  (deleted references become `#REF!`). Named ranges and other-sheet
  references are not shifted.
- `allowStructureEdits` adds "Insert row above/below", "Delete row",
  "Insert column left/right" and "Delete column" to the cell context menu
  (acting on the selected rows/columns) and the column items to the column
  header menu. Core exports `getStructureMenuItems` and pure helpers
  (`insertRowsAt`, `removeRowsById`, `insertColumnAt`, `removeColumnById`, ...);
  the formula subpath exports `shiftFormulaReferences` and `shiftFormulaCells`.
- Per-row resize: `rowResize` adds a drag handle to the bottom edge of each row
  number (with `showRowNumbers` / `cellReferences`); `rowHeights` (controlled)
  and `onRowResized(rowId, height)`. Off with virtual scrolling and windowed
  data sources.
- `useUndoRedo` returns `recordAction({ undo, redo })` for custom undo steps.
- `remapMergedCells(merges, axis, beforeIds, afterIds)` carries `mergedCells`
  through row/column inserts and deletes (grow, shrink, move the anchor, drop
  single-cell merges). Row resize works with `frozenRows`.
- Find & Replace: `findReplace?: boolean` on `OGrid` and `DataGridTable`.
  Ctrl+F opens Find and Ctrl+H opens Replace while the grid has focus (the
  browser's find is untouched otherwise) in a compact panel at the grid's
  top-right, built from each kit's own controls. Options: match case, match
  entire cell, within selection, by rows / by columns, look in values
  (displayed text) or formulas (raw content). Enter / Shift+Enter step through
  matches with wrapping; the current match becomes the active cell, on its page
  and scrolled into view under virtual scrolling; all matches are highlighted
  (`--ogrid-find-match-bg`) and the "3 of 12" count is announced. Replace runs
  through `valueParser` and `onCellValueChanged`, skips read-only cells and
  reports how many, and Replace all is one undo step. Escape closes and returns
  focus to the grid. Headless: `useFindReplace` in `@alaarab/ogrid-react`, and
  `findMatches`, `findNextMatchIndex`, `planReplace` and `replaceInCellText` in
  `@alaarab/ogrid-core`.
- Excel keyboard and selection behaviors:
  - Type-to-replace: typing a character on a selected editable cell opens its
    editor with that character in place of the value (text, number and date
    cells; a `richSelect` opens searching for it, a `select` opens its list;
    boolean cells and Ctrl/Cmd/Alt chords don't start an edit; IME input opens
    an empty editor).
  - Shift+Enter commits an edit and moves up (and moves up when not editing).
    With more than one cell selected, Enter / Tab (and Shift+Enter /
    Shift+Tab) move the active cell through the selection without collapsing
    it, wrapping at its end, including after committing an edit.
  - Shift+Home / Shift+End extend the selection to the row's first / last
    column; Ctrl+Shift+Home / Ctrl+Shift+End to the grid's first / last cell.
  - Ctrl+R fills right (Ctrl+D turned sideways). Ctrl+; enters today's date and
    Ctrl+Shift+; the current time into the active cell, through the column's
    value parser.
  - F4 while editing a formula (in the cell or the formula bar) cycles the
    reference at the caret: `A1` -> `$A$1` -> `A$1` -> `$A1`.
  - Whole column / row selection: click a column letter or row number (with
    `cellReferences`), Shift+click or drag across headers to extend; Ctrl+Space
    selects the selection's columns, Ctrl+Shift+Space everything, and
    Shift+Space its rows when `rowSelection` is off (with row selection on,
    Shift+Space still toggles the row). These are plain ranges, so copy,
    Delete, fill and status bar aggregates work on them.
  - The name box is editable: type `B3`, `A1:C5`, `B:D`, `2:4` or a name from
    `namedRanges` and press Enter to select it; Escape reverts. An invalid or
    hidden reference is flagged with `aria-invalid`.
  - `@alaarab/ogrid-core` exports `computeRangeCycleStep`,
    `cycleReferenceAtCaret` and `parseSheetReference`; inline editors accept
    `initialText` and `onCommit(value, { move })`.
- Wrap text like Excel: a column's `wrapText` (or `wrapText: (row) => boolean`)
  wraps its text at the column width, keeps line breaks and sits at the top of
  the cell, and rows grow to fit. A manual row height (`rowHeights`, row
  resize) wins and clips the text, as in Excel. Alt+Enter (Option+Enter on
  macOS) inserts a line break in the inline editor, which becomes a textarea
  that grows with its text (wrapped cells and text with line breaks open in
  one); Enter still commits. Pasting a quoted multi-line cell keeps its line
  breaks in one cell. Core exports `isCellWrapped`.
- Variable row heights with virtual scrolling: manual heights (`rowHeights`,
  `rowResize`) are part of the scroll geometry, and grids with wrapped columns
  measure rows as they render (unrendered rows use `rowHeight`), keeping the
  visible rows in place as heights settle. The scaled model past the browser
  height cap and windowed sources keep one row height.
- `@alaarab/ogrid-react-xlsx`: sheet row heights render (scaled to the grid's
  row height against the sheet's default row height), rows can be resized and
  the heights are saved on export (`XlsxWorkbookDocument.setRowHeight`), wrapped
  cells show their line breaks, and typing a line break with Alt+Enter turns on
  Wrap Text for the cell.
- Freeze panes commands, shared by both kits: `allowFreeze` adds a Freeze
  section to the cell context menu — "Freeze panes" (rows above and columns
  left of the active cell), "Freeze top row", "Freeze first column" and
  "Unfreeze panes". New `frozenColumns` / `defaultFrozenColumns` /
  `onFrozenColumnsChange` pin the first N displayed columns left, next to the
  existing `frozenRows` and its new `defaultFrozenRows` /
  `onFrozenRowsChange` pair. Core exports `getFreezeMenuItems`.
- `@alaarab/ogrid-react-xlsx`: the formatting toolbar gains a Borders menu
  (all / outside / inside / top / bottom / left / right / no border, with line
  style and color; outside/inside are resolved per cell across the selection)
  and Font family and Font size menus (the workbook's own fonts plus the common
  ones; sizes 8–72). Both are undoable and saved on export. When editable, the
  cell context menu also freezes panes, recorded in the document
  (`XlsxWorkbookDocument.setFreeze`) and written to the worksheet's frozen view
  on export.

### Changed

- Validation dialog chunks and their UI dependencies have separate Brotli
  budgets; size checks exclude these deferred assets from the main entries.

- Find/Replace panels, cell-note popovers and XLSX formatting controls load
  when opened. The no-bundler XLSX package preserves local lazy chunks for
  optional UI, drag behavior and media; copy its complete `dist/` directory.

- `@alaarab/ogrid-react-xlsx`: edits use one chronological workbook undo
  history to preserve cross-sheet consistency. The default cell cap is
  5,100,000 (100k data rows × 50 columns plus a header), with direct row
  mapping and fewer initialization copies; a repeatable dense benchmark
  documents ExcelJS's memory cost.
- Shift+Space in a data cell selects the row as a cell range when
  `rowSelection` is off (it did nothing before). The name box renders as an
  `<input>` (same `aria-label`) instead of an `<output>`.
- Clicking a column header's name in the React kits now sorts by that column
  (click again to reverse), as the docs described; it used to need the column
  menu. A press that turns into a column drag doesn't sort. Keyboard users
  still sort from the column menu.
- `rowResize` now works with virtual scrolling, and `rowHeights` applies
  without `rowResize`.
- Ctrl+Z / Ctrl+Y work while no cell is active (e.g. after deleting the
  selected rows).
- `@alaarab/ogrid-react-xlsx`: columns use the sheet's widths (Excel's
  default 64px when unset) instead of a fixed 120px, and numbers show in
  Excel's General format when a cell has no number format (`0.3`, not
  `0.30000000000000004`).
- `@alaarab/ogrid-react-xlsx`: the formatting toolbar is redesigned as a
  compact spreadsheet toolbar: inline SVG icons, grouped sections, a
  strikethrough toggle, palette popovers for fill and font color (theme and
  standard colors, No fill / Automatic, custom color) with the active cell's
  color shown under the icon, and a themed number format menu. Toggles and
  alignment show the active cell's style (`aria-pressed`), formatting buttons
  are disabled until a cell is selected, arrow keys move between controls,
  and colors follow the `--ogrid-*` theme variables in light and dark mode.
  The toolbar now also carries the Borders and Font family/size menus, so
  borders and fonts are editable rather than display-only.
- Cells merged away in the source file read as empty instead of repeating the
  merged block's value.
- Merged cells and frozen rows are passed to OGrid as `mergedCells` and
  `frozenRows`; they display once the grid supports those props.

### Fixed

- Streamed workbooks carry mapped validation rules into Enable editing and
  restore validation serialization after worker hydration, retaining date
  formula bounds in native workbook export as well as edited document export.

- Data validation preserves independent relative anchors, unloaded fragments, formula date bounds, clock bounds, comma-containing lists and 1904 workbook dates in XLSX round-trips. Restored legacy mapper dropdowns and exposed per-cell rules on `SheetGridData`.
- Warning cut/paste and fill decisions retain one undo transaction; validated drag moves preserve rejected sources. Structural edits and undo shift validation references, anchors and targets. Candidate formulas reject direct, indirect, range and inactive-branch cycles without changing the live engine.

- Range moves reject protected source cells before writing destinations,
  including dynamic-array spill children. Spill anchors can move across frozen
  panes and restore their spill with one undo step.

- XLSX structural undo/redo snapshots retain their own spill output caches, so
  a later formula recalculation cannot change the restored array values.

- Clicking a cell whose text is wider than its fixed-width column no longer
  paints the text over the neighbouring cells. The active cell clips its
  content like Excel does. The fill handle now renders next to the cell
  content inside the `<td>`, so clipping no longer hides it.

## [2.18.0] - 2026-10-06

### Added

- The row-selection checkbox column is part of keyboard navigation: Left
  Arrow from the first data column reaches it, Space toggles the row and
  Shift+Space selects the range from the last toggled row. Space on an editable
  boolean cell toggles it.
- `FormulaBar` accepts `onReturnFocus`, and `IFormulaCellWriter` has an
  optional `focusActiveCell()`.
- Roving focus: DOM focus now sits on the active cell (`tabIndex=0` on one
  cell, `-1` on the rest), following the WAI-ARIA grid pattern. Screen readers
  announce the focused cell with its row and column context, Tab enters the
  grid once on the active cell and leaves from the last cell, and focus returns
  to the cell after an edit commits or is cancelled. When the focused row is
  virtualized out of the DOM, the grid wrapper holds focus until it renders
  again.
- Headless `useGridFocus` returns `getCellProps(row, col)` (`tabIndex`, `ref`,
  `onFocus`, `onBlur`; new `GridFocusCellProps` type) for the same roving
  tabindex on your own table. `UseActiveCellOptions` is exported.
- `@alaarab/ogrid-core` exports the shared spreadsheet helpers that both the
  component and headless hooks now use: `computeFillDragEdits`,
  `captureCutSource`, `resolveCutClear`, `getSelectAllRange`,
  `computeAutoScrollDelta` and `computeArrowNavigation`.
- `@alaarab/ogrid-react-radix` and `-react-fluent` publish a CSS-free entry
  under the `"node"` export condition, so Vite SSR (dev and `vite build --ssr`)
  and Vitest can load the kits. Bundlers still resolve the styled entry.
- Premium editors: DatePicker and DateTimePicker day grids and ColorPicker
  swatches are keyboard-operable (arrows, Home/End, PageUp/PageDown, Enter or
  Space), and ColorPicker focuses the selected swatch on open.
- `dataSourceKey` prop (also on `useHeadlessGrid` and `useFilterOptions`):
  when set, only a key change refetches, resets the windowed cache or reloads
  filter options. Without it, an inline `dataSource` object whose properties
  are unchanged no longer counts as a new source.
- Headless `useCellClipboard` returns `onCopy(event)` and `onCut(event)` for
  the native `copy`/`cut` events (new `CellClipboardCopyEvent` type), next to
  `onPaste`.
- Headless `useGridFocus` supports Ctrl/Cmd+Arrow and Ctrl+Shift+Arrow jumps,
  matching `<OGrid>`. Pass the new optional `isCellEmpty(row, col)` for
  Excel-style data-region jumps; without it, jumps go to the grid edge.
- `computeFillRange` in `@alaarab/ogrid-core` computes a fill-handle target
  range; both the component and headless `useFillHandle` use it.
- Headless `useCellClipboard` returns an `onPaste(event)` handler for the
  native `paste` event (new `CellClipboardPasteEvent` type). Wire it on the
  table container so Ctrl+V works without clipboard read permission.
- Keyboard column resizing. Resize handles are focusable separators
  (`role="separator"`, `aria-valuenow`, `aria-valuemin`) labelled
  "Resize column <name>". Arrow keys resize by 10 px (Shift by 1 px), Home sets
  the minimum width, Escape restores the width at focus time and Enter returns
  focus to the grid. Keyboard resizes fire the same `onColumnResized` and
  column-state updates as pointer drags.
- Docs: a "Spreadsheet Hooks" section with a `/headless` landing page and one
  page per hook (`useHeadlessGrid`, `useInlineEdit`, `useRangeSelection`,
  `useFillHandle`, `useCellClipboard`, `useUndoRedo`, `useGridFocus`,
  `useGridVirtualization`), each with a live demo on a plain `<table>`, the
  real `Params`/`Result` tables and cross-links from the API and feature pages.

### Fixed

- Fluent: the border beside a right-pinned column is 1px again (it doubled at
  the far-right scroll position after the border-model change), and the line
  under the column-group row runs across the checkbox and row-number columns.
- Date-time and time pickers write values back in the stored shape: ISO
  separator, seconds and fraction, the original time zone, and `Date` or epoch
  number types are kept. TimePicker reads values like `"14:30:00"`.
- The column-letter row's checkbox and row-number spacers are sticky, so
  column letters no longer slide over those columns when scrolling sideways.
  Fluent no longer shows a 1px seam beside sticky columns.
- MCP: the live bridge reads state from `IOGridApi` alone (`getData` and
  related options are optional), and `detect_version` reports the installed
  package version and flags a minor-version mismatch with the docs server.
- Formulas work with host-controlled undo (`onUndo`/`onRedo`): formula edits,
  paste, fill and formula-bar writes are reported through
  `onCellValueChanged` (with the formula text) so the host history records
  them, and formulas stored in data load and follow undo/redo. Previously
  Ctrl+Z skipped formula edits and could write formula text as a plain value.
- Inline `dataSource` objects no longer refetch the visible window on every
  render, and a real source swap after inline re-renders is no longer missed.
- Filter options: switching data source clears the previous source's options,
  each field shows its options as soon as they load, and an inline
  `peopleSearch` function no longer causes an endless re-render.
- `onSelectionChange` reports `selectedItems` for every selected row, not only
  rows on the current page, for checkbox clicks, the header checkbox,
  `setSelectedRows`, `selectAll`, `deselectAll` and `resetGridState`.
- A Space toggle on a row checkbox after a shift-click toggles one row instead
  of re-applying the shift range.
- Ctrl/Cmd+C and Ctrl/Cmd+X copy and cut through the native `copy`/`cut`
  events, writing TSV to the event's clipboard data. Copying now reaches the
  system clipboard on plain http and without clipboard write permission. The
  context-menu Copy/Cut still use `navigator.clipboard.writeText()`.
- The fill handle fills along one axis only, like Excel: whichever axis the
  pointer is farther outside the source block on (ties fill down). Diagonal
  drags no longer fill a rectangle.
- Inserting or deleting rows no longer re-sorts a sorted grid when
  `getRowId` is set. Existing rows keep their current order (Excel-style, as
  for edits), new rows that pass the active filters are appended at the end,
  and deleted rows drop out. Changing the sort, filters or columns still does a
  full re-sort. Grids without `getRowId`, or with duplicate ids, keep the
  previous behavior. Applies to the worker sort path too.
- Ctrl+V and Shift+Insert paste from the native `paste` event instead of
  `navigator.clipboard.readText()`, so pasting works on plain http and in
  browsers that deny clipboard reads (Firefox, Safari). The context-menu Paste
  still uses `readText()`. On plain http, Ctrl+V now pastes the OS clipboard
  and falls back to the in-page copy only when the event carries no text.
- Export `SortState` (the type of `useHeadlessGrid`'s `initialSort`/`sort`) from
  `@alaarab/ogrid-react` and both kits.
- Docs: headless examples no longer spread `getEditorProps()` onto an `<input>`
  or pass `undo.onCellValueChanged` straight to `onCellEdit`; both were type
  errors against the real hook signatures.

### Changed

- In-cell checkboxes (row selection and boolean cells) are no longer tab stops,
  so Tab enters and leaves the grid in one step, per the WAI-ARIA grid pattern.
  The header select-all checkbox stays a tab stop. The accessibility guide
  explains how custom cell renderers should do the same.
- Enter or Escape in the formula bar returns focus to the active cell.
- The grid wrapper is no longer a separate tab stop, and the `aria-live`
  region that announced cell moves is removed (focus announces the cell
  instead). Shift+Tab from the first cell goes to the previous focusable
  control. Bundles grow by about 1 kB.
- Headless `useFillHandle` selects the filled range after a fill that extends
  the source, as `<OGrid>` and Excel do.
- Internal: the component clipboard, fill, selection and keyboard hooks share
  their spreadsheet logic with the headless hooks instead of duplicating it,
  so the two cannot drift. No component behavior change.
- The Fluent kit uses the separate border model, like Radix, to fix the sticky
  column seam.
- Browser tests serve the example apps as production builds and run the
  labeled-filter cases on Fluent too. Fluent e2e time dropped from about 13 to
  about 2 minutes.
- With host-controlled undo and formulas, `onCellValueChanged` receives formula
  text (for example `=A1*2`) as `newValue` and the host stores it in its data.
- `useHeadlessGrid`, `useInlineEdit`, `useFillHandle` and `useCellClipboard`
  take and return `@alaarab/ogrid-react`'s `IColumnDef<T>` instead of core's,
  so `grid.columns[i]` can be passed to helpers typed with the package type.
  Plain column object literals still compile; a variable explicitly typed as
  core's `IColumnDef` with a non-component `cellEditor` may need a cast.
- Docs: the docs site is type-checked in CI (`turbo typecheck`), and demos
  that passed nonexistent props (`pagination`, `defaultSortField`) or the old
  `useUndoRedo` shape now use the current API.
- Raise the `react-xlsx` and `react-xlsx-browser` size budgets from 400 kB to
  425 kB. ExcelJS is 75% of those bundles, so the budgets guard an upstream
  dependency; at 98% utilisation any ExcelJS patch release failed CI.
- Add `check:exports`, a static public-API check run in CI and before publishing:
  the Radix and Fluent kits must export identical names, hook `Params`/`Result`
  types must travel with their hooks, and every name the docs import from an
  OGrid package must exist. The React 17/18 packed-package check now also
  renders a premium popover editor from `@alaarab/ogrid-react-inputs`.
- Refresh workspace dependencies and the Bun lockfile, including React 19.3,
  Fluent UI, the MCP SDK, Zod, build/test tooling, and Size Limit 14 with the
  esbuild plugin to preserve CSS-inclusive bundle checks. Update CI
  to Node 26.10.0 and Codecov 7.1.1. Upgrade Mermaid to 12.1 with explicit
  classic/Dagre diagram styling; docs now require Safari/iOS Safari 17.4+.

### Security

- Override docs-only build dependencies to patched releases: tinypool 2.1.2
  (two critical advisories), postcss-selector-parser 7.1.6 and katex 0.18.11.
  braces 3.0.3 has no published fix and is build-time only. None of these ship
  in published packages. See `.github/dependency-updates/2026-10-05.md`.
- Resolve esbuild to the patched 0.28.2 release throughout the workspace.

## [2.17.3] - 2026-10-02

### Fixed

- Cut/paste preserves source values when destination cells are read-only,
  reject validation, or fall outside the grid. Both component and headless
  clipboard hooks clear only successfully transferred cells; headless
  `useCellClipboard` accepts an optional `getRowId` for stable pending cuts.
- A formula can be replaced with a literal equal to the row's underlying
  value, including from the formula bar, with undo/redo preserved.
- Windowed data sources use loaded rows at their absolute positions for
  formulas and formula-bar edits. `getDisplayedRows`, selection callbacks,
  and `selectAll` expose loaded records without including placeholders or
  allocating a dense copy of the full data set.
- Document the lossy effect of promoting XLSX headers referenced by formulas
  and the options for preserving original worksheet references.

### Security

- Update brace-expansion, DOMPurify, fast-uri, ip-address, and
  serialize-javascript to patched versions in the workspace dependency graph.

### Changed

- Run date-format browser coverage for Fluent as well as Radix. Add runtime
  checks for the standalone XLSX browser bundle and packed packages on React
  17 and 18, alongside existing React 19 coverage.
- Gate publishing on the full browser matrix, docs browser test, standalone
  bundle checks, supported React compatibility, and published type checks.
  Validate internal versions in both manifests and the Bun lockfile, and
  refresh stale development and peer dependency snapshots before releasing.

## [2.17.2] - 2026-10-02

A broad correctness pass from a full multi-reviewer audit of the codebase:
formulas, XLSX import, keyboard and accessibility, windowed data sources,
virtual scroll, column state, clipboard/fill, editors, packaging and the MCP
server.

### Security

- Formula functions, huge ranges, hostile text (ReDoS) and deeply nested
  expressions can no longer freeze the page. Formulas that read more than
  5,000,000 cells or exceed a 20,000,000-unit work budget return `#VALUE!`;
  tighten both with the new `formulaLimits` prop for untrusted workbooks.
  WORKDAY.INTL with an all-weekend mask, MDETERM (now LU-based), COMBIN/PERMUT
  and matrix functions are bounded.
- XLSX/CSV loading checks file size and ZIP-declared sizes (including ZIP64)
  before parsing. Files over 50 MiB are rejected by default; raise
  `limits.maxFileBytes` for larger trusted files.
- CSV export guards every non-number value against formula injection and
  quotes after prefixing.
- MCP bridge: a malformed request URL gets a 400 instead of crashing the MCP
  process, oversized bodies get a 413, state pushes and command payloads are
  validated, and only the targeted grid can post a command result. The
  localhost Origin/Host protections are unchanged.

### Added

- `formulaLimits` prop (and `limits` option on `FormulaEngine`):
  `maxRangeCells` and `maxWork` per formula.
- `onClipboardError` prop: called when reading the system clipboard fails on
  paste (the paste is abandoned instead of pasting stale content).
- `IOGridApi.scrollToRow` now works (it was a no-op), with `start`/`center`/
  `end` alignment on plain, virtualized and very large (scaled) grids.
- `FormulaEngine.onSheetChanged`, and an optional sheet name on
  `onCellChanged`/`onCellsChanged`, so cross-sheet formulas recalculate.
- `CellErrorBoundary` `resetKeys`, `useUndoRedo().clear()`,
  `WindowedDataState.loadedRows` and a `totalCount` prop on `DataGridTable`.
- Shift+Space toggles the active row's selection.

### Changed

- **Formulas follow their records.** Formulas, A1 references, column letters,
  row numbers, the name box and the formula bar share one coordinate model, so
  sorting, filtering, paging and hiding/reordering columns keep formulas on the
  right cells. In `cellReferences`/`formulas` mode, row numbers show each
  record's A1 row (not 1..n after a sort) and a hidden column leaves a gap in
  the letters, as in Excel. `initialFormulas` rows index into `data`.
- Formula date functions return `Date`s at UTC midnight, date arithmetic gives
  Excel serial days (`=DATE(2024,3,1)+30` is 45382), and numbers passed to date
  functions are read as Excel serials. Mixed-type comparisons follow Excel
  (`"10"=10` and `""=0` are FALSE).
- Dates use one convention everywhere (UTC calendar days) across display,
  filters, sorting and editors. Text filters match a cell's displayed text as
  well as its raw value. Status bar Count/Min/Avg ignore blank and non-numeric
  cells. Text sorts are locale-aware.
- Keyboard: Shift+Arrow, Shift+PageUp/PageDown and Shift+click extend the
  selection from the active cell, which stays put as the anchor. Tab moves
  between cells Excel-style but leaves the grid at the first/last cell.
- Popover layers (`--ogrid-z-popover`, `--ogrid-z-filter-popover`,
  `Z_INDEX.DROPDOWN`, `Z_INDEX.FILTER_POPOVER`) default to 10001 so menus and
  filters work in fullscreen. Override the variables if a host modal must sit
  above them.
- Grid rows are now memoized. If you mutate a row object in place, replace it
  (immutable update) so the row repaints.
- `calculateDropTarget().targetIndex` is the dragged column's final index.
- Virtual-scroll grids without a configured row height render fixed 36px rows
  to match the virtual math.
- Header menu triggers are labelled "<column> column options"; menu items use
  `menuitem` roles; editable cells are no longer `role="button"`.
- `@alaarab/ogrid-inputs`: `normalizeHex` uppercases and keeps alpha,
  `parseTags` de-duplicates, `parseDate` rejects trailing text, `snapToStep`
  rounds away float noise. TimePicker has an Apply button and DateTimePicker a
  text input.
- XLSX `mount()` without a workbook or file throws instead of showing
  "Loading..." forever.
- `optionsSource` and `yearsCount` on column filters are deprecated (they never
  had an effect).

### Fixed

- **XLSX import:** filled-down (shared) formulas expand per cell instead of all
  showing the first cell's value; formula references are rebased when the
  header row is promoted; switching sheets or workbooks no longer keeps the
  previous sheet's formulas, sort or undo; cached results, error values,
  cross-sheet and `_xlfn.` formulas, duplicate headers and empty workbooks are
  handled; the CSV parser handles quotes, CRLF, BOM and `;`/`|`/tab
  delimiters; export writes valid formulas and no NaN/Infinity.
- **Formulas:** editing, paste, fill, delete, cut and undo/redo recalculate
  dependents with the new values and are undoable; a plain value replaces a
  formula; Enter in the formula bar no longer deletes the formula; clearing a
  cycle recovers; plus many Excel-compatibility fixes (criteria and wildcards,
  logical coercion, rounding, CORREL, MODE, NETWORKDAYS holidays, ROW()/
  COLUMN(), TEXT formats, RATE, XLOOKUP, INDIRECT/OFFSET).
  `FormulaError` is a single class across entry points, so errors keep their
  styling.
- **Keyboard:** Backspace/Delete/Ctrl+X/Ctrl+V typed in filters, popovers,
  menus and editors no longer edit grid cells; editors keep Home/End/PageUp/
  PageDown and commit on Tab; boolean editors take focus; Escape only exits
  fullscreen when nothing else handled it.
- **Accessibility:** the column header menu (the only way to sort) and the
  context menu are keyboard operable with menu semantics and focus return; the
  Radix column chooser is reachable; ranges expose `aria-selected`; SideBar and
  SheetTabs follow the tabs pattern; reduced motion is respected.
- **Selection and clipboard:** single-row selection works with numeric row
  ids; the fill handle and Ctrl+D tile multi-cell sources; a cut tracks rows by
  id so sort/page changes can't clear the wrong cells; paste works under
  StrictMode; unchanged edits don't fire `onCellValueChanged`.
- **Windowed data sources:** rows reload after sort/filter/refresh/swap instead
  of sticking on placeholders or showing another row's values; keyboard, copy,
  fill, editing and select-all work over loaded rows; pagination is hidden.
- **Virtual scroll:** no blank band on very large datasets; keyboard navigation
  scrolls unrendered rows into view; PageUp/PageDown sizing; short containers.
- **Columns:** uncontrolled reorder works; header cells follow column order and
  responsive hiding; drag-resize fires `onColumnResized` and reaches
  `getColumnState`; `applyColumnState` widths apply after mount; `minWidth` is
  respected.
- **Controlled props:** `onUndo`/`onRedo`/`canUndo`/`canRedo` drive Ctrl+Z/Y and
  the context menu; worker sort follows controlled sort; header select-all keeps
  other pages' selections; `cellEditorPopup: false` no longer disables custom
  editors.
- **Styles:** fullscreen no longer hides popovers and editors; row-number and
  checkbox columns stay fixed beside pinned columns; pinned selected cells stay
  opaque; Fluent grouped headers and column chooser; sort arrows in both kits;
  `--ogrid-selection` is still honored.
- **Filters:** multi-select choices survive re-renders; people-search and
  option-loading races; SideBar text filters can be cleared; a throwing cell
  renderer is reported once.
- **Editors:** TimePicker and Slider commit mouse input; `minuteStep <= 0` no
  longer hangs; DateTimePicker keeps unparseable values and is keyboard
  operable; date editors refuse half-typed text.
- **Packaging:** React entries start with `"use client"` (Next.js App Router);
  `@alaarab/ogrid-react` and `@alaarab/ogrid-react-inputs` load on React 17
  under strict ESM; `process.env` reads are guarded; the status bar `panels`
  option works. Note: the Radix and Fluent kits still need a bundler on React
  17, because Radix/Fluent themselves import `react/jsx-runtime`.
- **MCP:** `ogrid://docs/{path}` resources resolve; bridge heartbeats keep grids
  listed; URL-encoded grid ids work; the bridge exits with its client.

### Performance

- Selecting, navigating or editing re-renders only the affected rows instead of
  every visible row; `<OGrid>` props and handle are stable across renders.
- Faster filtering, worker sort, range reads and fill on large grids; column
  drag hit-testing measures header cells only; aggregations run only when the
  status bar is shown.

## [2.17.1] - 2026-09-23

### Security

- CSV export prefixes values that start with `=`, `+`, `-`, `@`, tab or CR with
  `'`, so opening the file in a spreadsheet can't run them as formulas. Plain
  numbers like `-5` are unchanged. Opt out with `preventFormulaInjection: false`
  (`escapeCsvValue` options, or `FormulaExportOptions`). Values containing a
  bare `\r` are now quoted.
- `@alaarab/ogrid-react-xlsx`: a tiny `.xlsx` with one far-away cell no longer
  freezes the tab. Only populated cells are read, and loading is capped by
  `maxRows` / `maxCols` / `maxCells` (new `limits` prop on `XlsxGrid`,
  `XlsxWorkbookGrid` and `mount`). Truncated sheets show a notice, and
  `sheetToGridData` returns `truncated`.
- Formula engine resource limits: ranges are tracked as ranges (no per-cell
  dependency expansion), huge ranges are clamped to the grid, and `REPT`,
  `SEQUENCE` and `SUBSTITUTE` can no longer exhaust memory or hang.
- MCP bridge: refuses non-localhost `Origin`s and `Host` headers (DNS
  rebinding), requires `application/json` for writes, caps request bodies at
  10 MB, and evicts stale grids, commands and results.

### Fixed

- Replacing the grid's data with a different array of the same length now
  re-sorts and re-filters it (it used to reuse the old row order and ignore the
  filter). Cell edits still keep the Excel-style snapshot order.
- Swapping a (memoized) `dataSource` now refetches and rebuilds the windowed
  cache. Inline `dataSource` objects still don't cause refetch loops.
- Date filters match bare `YYYY-MM-DD` values on the selected day in every
  timezone. Numeric timestamps work in date columns.
- Mixed number/text columns sort in one consistent order (numbers first) on
  both the main-thread and Web Worker paths.
- Pasting keeps blank rows and Excel/Sheets quoted multi-line cells. Copying
  quotes cells containing tabs or line breaks instead of flattening them.
- Cut then paste onto an overlapping range no longer wipes the pasted cells;
  clicking a cell no longer cancels a pending cut or copy (Escape does).
- Escape followed by blur cancels an edit instead of saving it; Enter followed
  by blur saves once.
- Ctrl+Shift+Z (and Ctrl+Z with Caps Lock) now redo/undo. Deleting a range is a
  single undo step, and a throwing change handler can't leave undo stuck.
- Drags (selection, fill, column resize and reorder) end cleanly on
  `pointercancel` or when the window loses focus, instead of staying stuck.
- Dragging the fill handle up or left fills from the source cell.
- `useHeadlessGrid().allFilteredRows` returns every filtered row, not just the
  current page.
- `useCellClipboard` resolves instead of rejecting when clipboard access is
  denied (new `onClipboardError`), and `canPaste` no longer causes a hydration
  mismatch. Copy works on plain-http pages.
- `useGridFocus`: the first arrow key focuses the first cell, and range updates
  no longer run inside a React state updater.
- Changing `rowHeight`/density re-measures virtual rows.
- Web Worker sort/filter falls back to the main thread on worker errors or a
  30s timeout instead of waiting forever.
- Formula engine: a throwing custom function yields `#VALUE!` instead of
  throwing; closing a cycle marks its dependents `#CIRC!`; `INDIRECT`/`OFFSET`
  recalculate when their targets change; scientific notation (`1e5`) parses;
  non-finite results are `#NUM!`/`#DIV/0!`; whitespace, hex and `Infinity`
  text no longer coerce to numbers; unterminated strings are errors; sheet
  names with digits, `:` or `,` work in references.
- `@alaarab/ogrid-inputs`: `getMinuteOptions` with a zero/negative step no
  longer loops forever; `parseDate` accepts years below 100.
- react-radix works on React 17 again (it used `useId` and
  `useSyncExternalStore`).
- Fluent: filter options no longer overlap on touch devices, and the popover
  cell editor is positioned correctly on first open.
- Column chooser checkboxes no longer collide on ids when two grids share a
  page.

### Changed

- Accessibility: filter popovers take focus when opened and return it to the
  filter button on close (both kits). The grid exposes
  `aria-rowcount`/`aria-colcount`, `aria-rowindex`/`aria-colindex` and
  `aria-multiselectable`, and announces the active cell through a polite live
  region. Sheet tabs (`SheetTabs`, xlsx workbook tabs) support arrow/Home/End
  keys with a roving tabindex.
- Radix: the context menu, column header menu and popover cell editor keep the
  grid's scoped theme tokens (`usePortalTheme` is now exported from
  `@alaarab/ogrid-react`, along with `useCoarsePointer`).
- Fluent: the `--ogrid-*` bridge on `FluentProvider` has zero specificity
  (`:where()`), the loading overlay follows dark themes, `--dt-*` variables are
  scoped to the header, and cells use the shared delegated event handlers
  (fewer per-cell closures).
- `@alaarab/ogrid-react-xlsx` requires React 18 or 19 (`mount()` needs
  `react-dom/client`), and declares its Radix dependencies.
- `@alaarab/ogrid-react-radix` no longer lists the unused
  `@radix-ui/react-dropdown-menu` peer.
- Published type declarations use explicit `.js` paths, so they resolve under
  `moduleResolution: node16`/`nodenext`; subpath exports gained
  `typesVersions`. `@alaarab/ogrid-react-xlsx-browser` now ships types and
  keeps its CSS import under tree-shaking. Every package ships a LICENSE.
- Releases: prereleases publish under the `next` dist-tag, dependents of a
  failed package are held back, and a dry run validates the packed packages.

## [2.17.0] - 2026-09-07

### Changed — dependency and toolchain upgrades

- Update all direct development and runtime dependencies to current stable
  releases, including TypeScript 7, Jest DOM 7, Jest Axe 11, PostCSS Modules 9,
  and Size Limit 13; refresh transitive dependencies within supported ranges.
- Update React to 19.2.8, Radix primitives, Fluent UI, TanStack Virtual, Vite,
  Storybook, Docusaurus, the MCP SDK, and Zod. React 17–19 peer compatibility
  remains available to consumers.
- Use Bun 1.4.2 and current GitHub Actions, with Node 26.8.1 in CI. Repository
  development requires Node 22.18 or newer; published package runtime engines
  are unchanged. Generate MCP declarations with the TypeScript 7 CLI.


### Added — labeled filters

- Multi-select choices accept strings or `{ value: string, label: string }` in
  `filterable.options`, `filterOptions`, and `IDataSource.fetchFilterOptions`.
  Menus search and display labels; filter state and requests retain raw string
  values. Radix, Fluent, and sidebar filters support both forms.
- Static column options now take precedence over fetched/data-derived options,
  including an explicitly empty array, and avoid unnecessary options requests.

### Fixed — Radix mobile controls and popup themes

- Filter triggers and pagination controls use 44px touch targets on coarse
  pointers. Virtual filter rows use matching 44px spacing, and pagination wraps
  within narrow screens. Filter and chooser popovers fit the available viewport.
- Portaled filter and chooser menus preserve wrapper-scoped OGrid tokens and
  track host theme changes while open. Inputs and menu text use theme colors.

## [2.16.0] - 2026-08-31

### Added — "All" page size (core + react + both UI kits)

- **`pageSizeOptions` accepts the literal `'all'`** (e.g. `[50, 250, 500, 'all']`),
  rendered as "All" in the page-size dropdown. Selecting it shows every filtered
  row on a single page, with the info text reading "Showing 1 to N of N". The
  value is sticky: it resolves against the current filtered total, so the grid
  keeps showing everything when the dataset shrinks, grows, or refilters.
  `defaultPageSize`, the controlled `pageSize` prop, and the headless
  `useHeadlessGrid` pagination accept `'all'` too. A `PageSize` type
  (`number | 'all'`) is exported from core and react. With a server-side
  `dataSource`, `'all'` requests `Number.MAX_SAFE_INTEGER` rows via `fetchPage`.
- **Type note:** props that carry a page size widened from `number` to
  `PageSize`. Consumers with explicitly-annotated `(size: number) => void`
  handlers for `onPageSizeChange` need to widen the parameter to `PageSize`;
  inline handlers and grids that don't opt into `'all'` are unaffected.

## [2.15.3] - 2026-08-30


### Fixed — formula engine (core)

- **Postfix `%` returned a value 100× too large.** The parser encodes `X%` as
  `binaryOp('%', X, 100)`, but the evaluator computed `l * r / 100`, so the
  injected divisor cancelled itself out: `=50%` evaluated to `50` instead of
  `0.5`, and `=50%*2` to `100` instead of `1`. The evaluator now divides.
- **Clearing a formula left its dependents stale.** `setFormula(col, row, null)`
  dropped the cell's dependency edges and returned before cascading, so every
  cell referencing it kept the value it held while the formula still existed.
  The cascade is now captured before the graph is mutated, then recalculated.
- **Wide grids were wrongly marked `#CIRC!`.** The recalc guard counted cells in
  the recalculation order (fan-out) rather than dependency depth, so any grid
  with more than `maxChainLength` (default 1000) formulas referencing a shared
  input marked the overflow as circular. Cycle participants are now reported
  exactly by the dependency graph's topological sort. `IFormulaEngineConfig.maxChainLength`
  is deprecated and ignored.
- **Copy/fill corrupted formulas.** `adjustFormulaReferences` regex-replaced the
  raw formula string, so anything shaped like `<letters><digits>` was rewritten:
  `=LOG10(A1)` became `=LOG11(A2)`, and text inside string literals (`="Total A1"`)
  was rewritten too. Lowercase references were silently skipped. The rewrite is
  now driven by the tokenizer, so only real `CELL_REF` tokens are adjusted
  (references normalize to uppercase, as in Excel).

### Fixed — grid utilities (core)

- **Ctrl+Arrow navigation could hang the browser.** Both scan loops in
  `findCtrlArrowTarget` terminated on `p !== edge`, so a position on the far
  side of the edge — a stale `activeCell` left over after a filter shrank the
  row count — stepped away from the edge forever. The loops now use a
  directional bound. This module previously had no test coverage.
- **Client-side sort defaulted to the opposite direction of the worker path.**
  `processClientSideData` treated an unspecified `sortDirection` as descending
  while `workerSortFilter` treated it as ascending, so the same grid sorted
  differently depending on whether the async path was taken. Both now default
  to ascending.

### Fixed — packaging

- **ESM was published without `"type": "module"`.** All eight ESM-only packages
  emit `.js` files, which Node classifies as CommonJS when the field is absent,
  so `import '@alaarab/ogrid-core'` threw on Node 18 (the version `engines`
  declares) and worked on newer Node only via ESM syntax detection. The field is
  now set on core, inputs, react, react-radix, react-fluent, react-inputs,
  react-xlsx and react-xlsx-browser. The two `compile-styles` build scripts are
  renamed to `.cjs` to stay valid CommonJS.

## [2.15.2] - 2026-07-26

### Added — xlsx export (react-xlsx + core)

- **`exportToXlsx(items, columns, getValue, filename?, options?)`.** The
  inverse of the importer: exports grid data as a downloaded `.xlsx` workbook,
  mirroring `exportToCsv`'s call shape. Values export as native Excel types
  (numbers, dates, booleans), and an optional `formulas` array (the same
  `{col, row, formula}` shape `sheetToGridData` produces) emits live formula
  cells with cached results. Lower-level `workbookFromGridData` and
  `xlsxBlobFromWorkbook` are exported for multi-sheet assembly.
- **`triggerBlobDownload(blob, filename)`** (core): shared browser download
  helper extracted from `triggerCsvDownload`; exported from core, react, and
  both UI kits.

### Added — external column-chooser placement (core + react-radix)

- **`columnChooser="external"`.** A new placement that renders no built-in
  chooser, so a consumer can render the standalone `<ColumnChooser>` wherever
  they want — e.g. on the same line as an "{N} total" count — while lifting
  selection through the existing controlled `visibleColumns` /
  `onVisibleColumnsChange` props. Existing `'toolbar'` / `'sidebar'` / `false`
  behavior is unchanged. See the `ExternalColumnChooser` Storybook story.

### Fixed — in-grid empty state centered within the viewport (react-radix)

- The in-grid empty state ("No results found") rendered inside the
  `max-content` grid content, so it was left-pinned (a prior fix that kept it
  from being pushed off-screen-right when columns overflow). It now renders as
  a child of the viewport-width scroll container, so it is horizontally
  centered when columns fit **and** stays fully visible (never off-screen-right)
  when columns overflow. react-fluent is unchanged — its empty state still
  nests in the content and the centering override is scoped to the react-radix
  structure.

### Fixed — formula, date, and filter correctness (core)

- **Excel-faithful math/text/date functions.** `ROUND` now rounds halves away
  from zero (`ROUND(-2.5, 0)` → `-3`, not `-2`); `MOD` takes the sign of the
  divisor (`MOD(-3, 2)` → `1`); `TRIM` collapses runs of internal spaces to a
  single space; and `EDATE` clamps the day to the end of the target month
  (`EDATE(2021-01-31, 1)` → `2021-02-28`, not `2021-03-03`).
- **Timezone-safe date cell parsing.** The built-in `dateParser` no longer
  round-trips locale-formatted input (e.g. `3/15/2020`) through UTC, which
  shifted the saved day by one in positive-UTC-offset timezones. Bare ISO
  dates are preserved verbatim and ISO timestamps still resolve to their UTC
  date.
- **Worker/sync filter parity.** The Web Worker filter path coerced empty
  `multiSelect` cells to `''`, diverging from the synchronous path which keeps
  the empty string distinct from empty (null) cells. Both paths now agree.
- **Pagination range clamping.** `getPaginationViewModel` clamps a stale,
  out-of-range page before computing the item window, so a shrunk dataset no
  longer renders a nonsensical range like "41–3 of 3".

### Fixed — accessibility (react-radix + react-inputs)

- The Radix multi-select filter options now associate each `<label>` with its
  checkbox (`id` / `htmlFor`), so clicking the option text toggles it and
  screen readers announce the control.
- The custom date, time, slider, and color cell editors now give their text
  inputs an `aria-label`, so screen readers announce what each field edits.

## [2.15.0] - 2026-05-31

### Changed — cleaner default table chrome (react-radix)

Two opt-out-able defaults to make the radix grid read like a modern data
table (shadcn/Tailwind) rather than a spreadsheet:

- **No vertical cell gridlines by default.** `.dataTable th/td` no longer
  hard-codes `border-right`; it now reads `var(--ogrid-cell-divider, none)`,
  so only the horizontal row separators remain. Restore the gridlines per
  grid with `--ogrid-cell-divider: 1px solid var(--ogrid-border)`.
  Pinned-column dividers are unaffected.
- **Lighter toolbar strip when it holds only built-in controls.** When the
  toolbar carries just the column chooser / fullscreen button (no custom
  `toolbar` or secondary row), it now renders transparent and borderless
  instead of a full header-coloured bar — no more near-empty toolbar row
  above the header. (Shared `OGridLayout`, so this also affects the Fluent
  and Material wrappers — integration-test the downstream host apps before
  publishing.)

### Fixed — empty status bar rendered as a stray row below the grid

With `suppressRowCount` (and nothing selected), `getStatusBarParts`
returns no parts, but the status bar still rendered as a 33px
header-coloured band with a top border — reads as an extra empty row
under the table. `.statusBar:empty` now collapses to zero footprint
(no min-height / padding / border / background) while keeping the
`role="status"` aria-live node in the DOM, so the bar reappears intact
the moment a selection populates it. (Shared `_data-grid-table.scss` —
affects all React wrappers.)

### Fixed — empty-state message rendered off-screen on wide grids

The in-grid empty state ("No results found") centered itself across the
full grid content width. When the columns were wider than the viewport
(common with many columns), the centred message landed past the right
edge and the empty table read as a blank void. It now sticks to the
scroll viewport's left edge and left-aligns, so it's always visible.
(Shared `_data-grid-table.scss` — affects all React wrappers.)

### Fixed — `preset-shadcn.css` defeated by the component's own injected CSS

`@alaarab/ogrid-react-radix`'s shadcn preset bound its token mappings at
`:where(:root)` (specificity 0,0,0), the same specificity the base
`index.css` uses for its built-in defaults. Because the component bundle
auto-injects `index.css` at mount (`index.js` → `import './index.css'`),
that base CSS can land in the cascade *after* the host app's stylesheet
(where the preset was imported). On a tie, the later rule wins — so the
preset lost and the grid fell back to its neutral/blue palette instead of
the host's shadcn theme. Most visibly the active pagination button, focus
ring, row selection, and loading spinner rendered grey (light) / blue
(`#4da6ff`, dark) rather than the app's `--primary` / `--ring`.

The preset now binds at `:root` (specificity 0,1,0), which beats the base
`:where()` defaults regardless of injection order. No API change; existing
imports pick up the fix automatically. Consumers who worked around this
with their own `:root { --ogrid-* }` overrides can keep them (they still
win) or remove them.

## [2.14.1] - 2026-05-16

### Fixed — `@alaarab/ogrid-react-xlsx` row order

`XlsxGrid` rendered sheet rows sorted by the first column (OGrid defaults its
sort to `columns[0]` when no `defaultSortBy` is given) — a spreadsheet preview
should read top-to-bottom as authored. `XlsxGrid` now passes `defaultSortBy:
''` so rows keep their sheet order; columns remain click-to-sort.

## [2.14.0] - 2026-05-16

### Added — windowed (lazy) data source

`IDataSource<T>` now supports an optional **windowed** mode for very large
server-side datasets (millions of DB rows) without holding the dataset in
memory. Instead of page-based `fetchPage`, a windowed source implements:

```ts
interface IWindowedDataSource<T> {
  getRowCount(ctx): Promise<number>;        // scrollbar geometry (cheap COUNT)
  getRows({ start, end, sort, filters }): Promise<IRowWindowResult<T>>;
}
```

Virtualization requests only the visible row window; rows are fetched on
demand. A data source is treated as windowed when it provides both
`getRowCount` and `getRows` — use the `isWindowedDataSource()` guard to
detect it. `fetchPage` is now optional so a pure windowed source can omit it.

New `WindowedRowCache` / `createWindowedRowCache()` helper sits between the
grid and a windowed source: caches fetched rows by index, coalesces and
dedupes in-flight block fetches, returns synchronous loading placeholders
for not-yet-loaded rows, evicts the least-recently-needed blocks, and
invalidates on sort/filter change. New types: `IRowWindowParams`,
`IRowWindowResult`, `IRowQueryContext`, `WindowedRow`, `WindowedRowCacheOptions`.

### Added — full-dataset virtualization (decoupled from pagination)

`IVirtualScrollConfig` gains a `paginate?: boolean` option (default `true`).
With `virtualScroll={{ enabled: true, paginate: false }}` on a client-side
grid, OGrid virtual-scrolls the **entire** in-memory dataset in one continuous
viewport instead of virtualizing only the current page. Pagination is bypassed
and its controls are hidden. Previously virtual scrolling only ever windowed
the current 25–100 row page, so large datasets still required paging.

### Fixed — standalone DataGridTable virtualization

- A `DataGridTable` mounted directly with `virtualScroll.enabled` rendered zero
  body rows. The `data-virtual-scroll` marker was only on the inner `<table>`,
  so the height-contract CSS rule (`flex: 1; min-height: 0`) never reached the
  scroll container; it collapsed to header height and the virtualizer measured
  a 0px viewport, producing an empty visible range. The marker is now also on
  the scroll container, and a standalone virtual-scroll grid gets a `minHeight`
  fallback (`--ogrid-virtual-scroll-min-height`, default 480px) so it has a
  measurable viewport even without a height-providing flex parent.
- `useVirtualScroll` froze the visible range to its first (empty) value: it was
  memoized on the stable virtualizer instance, so re-renders triggered by async
  scroll-element measurement never refreshed the range. The range is now
  recomputed every render.

New export: `GRID_ROOT_VIRTUAL_SCROLL_STYLE` (the virtual-scroll variant of
`GRID_ROOT_STYLE`).

### Added — scaled spacer for million-row datasets

Browsers cap a single element's rendered height (~33.5M px), which a plain
virtual list hits at ~931k rows (rowHeight 36) — past that the last rows
become unreachable. `useVirtualScroll` now switches automatically to a
**scaled spacer**: the spacer is clamped under the cap and the browser
scrollTop is remapped through a scale factor (the AG-Grid DOM-virtualisation
technique), so a grid can virtual-scroll the full Excel row maximum
(1,048,576 rows) and beyond. No configuration — scaling engages on its own
when `totalRows * rowHeight` exceeds the cap. Core math: `computeScaledGeometry`,
`computeScaledWindow`, `scrollTopForRowScaled`, `MAX_SPACER_PX`. The hook now
also returns a `scaled` flag.

### Added — windowed rows wired into the grid render path

The windowed (lazy) data source is now consumed end to end. `OGrid` /
`DataGridTable` accept a `windowed` accessor; the virtualized body reads each
visible row by index from the cache and calls `requestWindow` as the viewport
moves. Rows that have not arrived yet render a `WindowedPlaceholderRow` — a
uniform-height loading skeleton, or an error row with a Retry button — so
scroll geometry stays correct while data streams in. A windowed data source
forces virtual scrolling on automatically. New export: `WindowedPlaceholderRow`.

### Fixed — infinite render loop in windowed data fetching

`useOGridDataFetching` keyed its windowed row-count effect on the
`stableFilters` object identity. Callers that did not pass a referentially
stable filters object re-ran the effect every render — `cache.setContext` →
`invalidate` → `onChange` → `setState` → re-render → … — an unbounded loop
that exhausted memory. The effect is now keyed on a content string.

### Changed — `@alaarab/ogrid-react-xlsx` virtual-scrolls large sheets

`XlsxGrid` previously rendered spreadsheet previews paginated (25 rows/page).
It now runs fully virtualized (`virtualScroll: { enabled: true, paginate:
false }`) with a fixed per-density row height, so CSV / XLSX previews scroll
continuously over the whole sheet — tens or hundreds of thousands of rows —
instead of paging.

## [2.13.0] - 2026-05-10

### Added — `@alaarab/ogrid-react-xlsx` headerRow option

`sheetToGridData()` now accepts a `headerRow` option, exposed all the
way up through `XlsxGrid`, `XlsxWorkbookGrid`, and the imperative
`mount()` API:

```ts
mount(node, { blob, headerRow: 'auto' });   // default — promote when row 1 looks like a header
mount(node, { blob, headerRow: 'header' }); // always promote row 1 (coerce to strings)
mount(node, { blob, headerRow: 'none' });   // legacy — A/B/C as column names, row 1 stays as data
```

### Changed — default sheet rendering promotes the header row

Default behaviour now matches how every spreadsheet tool actually
displays a sheet: when row 1 is all strings (and the sheet has more
than one row) it becomes the column header instead of a data row.
Column ids stay as Excel letters (`A`, `B`, …) so `cellReferences`,
`INDIRECT("A1")`, and any saved formulas keep resolving the same way.
`initialFormulas` row indices shift down by one to compensate; any
formula that lived on the now-stripped header row is dropped.

This fixes a long-standing UX bug where consumers using both
`cellReferences: true` (cell-letter strip) and the default
column.name = letter mapping rendered **two rows of A/B/C** above the
data with no real column titles. Pass `headerRow: 'none'` to restore
the pre-2.13 behaviour.

### Fixed — `publish:all` script now includes `react-xlsx`

The release helper was silently skipping `@alaarab/ogrid-react-xlsx`,
so xlsx releases had to be hand-published. It now runs in dependency
order alongside the other workspaces.

## [2.12.0] - 2026-05-06

### Changed — `@alaarab/ogrid-react-xlsx` swapped from SheetJS to ExcelJS

The previous SheetJS dep (`xlsx@0.18.5`) was unmaintained on npm and
permanently exposed two high-severity CVEs:
[CVE-2023-30533](https://nvd.nist.gov/vuln/detail/CVE-2023-30533)
(prototype pollution, CVSS 7.8) and
[CVE-2024-22363](https://nvd.nist.gov/vuln/detail/CVE-2024-22363)
(ReDoS, CVSS 7.5). The patched SheetJS 0.20.x is only distributed via
`cdn.sheetjs.com`, not npm.

We replaced it with [ExcelJS](https://github.com/exceljs/exceljs) — MIT,
actively maintained, npm-published, no known CVEs. The reader path
also handles CSV/TSV inline (RFC 4180), so single-sheet text files
keep working.

### Public API

- `workbookFromBlob(blob): Promise<ExcelJS.Workbook>` — returns an
  `ExcelJS.Workbook` instead of an `XLSX.WorkBook`. The shape now uses
  ExcelJS's `workbook.worksheets[]` / `workbook.getWorksheet(name)`
  instead of SheetJS's `workbook.SheetNames` / `workbook.Sheets[name]`.
- `sheetToGridData(worksheet)` — accepts an `ExcelJS.Worksheet | null |
  undefined` instead of an `XLSX.WorkSheet`. Output shape is unchanged:
  `{ columns, rows, initialFormulas }`. Formula cells are unwrapped
  from ExcelJS's `{ formula, result }` shape; rich-text cells flatten
  to plain strings.
- The previously-exported re-export of `XLSX` is gone. Consumers that
  were parsing workbooks themselves should switch to ExcelJS:
  `new ExcelJS.Workbook().xlsx.load(buffer)`.
- `XlsxGrid` / `XlsxWorkbookGrid` props now type `workbook` as
  `ExcelJS.Workbook`.

### Removed — legacy spreadsheet formats

`.xls` (binary, pre-2007), `.xlsm`, `.xlsb`, and `.ods` are no longer
supported by the reader. ExcelJS does not parse them, and there is no
maintained npm-published reader that does. Consumers who attached
those types should fall back to a "view source" path or convert
upstream to `.xlsx`.

### Workspace

All 11 packages bumped to 2.12.0 to keep the workspace versions in
sync (the lib swap only affects `@alaarab/ogrid-react-xlsx`; other
packages are unchanged in behavior).

## [2.9.0] - 2026-04-26

The "spreadsheet behavior on any table chrome" release. Six headless hooks
combine to give shadcn / Material / Fluent / your-own-table consumers the
same inline edit, range select, fill handle, copy/paste, undo, and keyboard
nav that the built-in `<OGrid>` ships. All additive — `<OGrid>` keeps working
unchanged.

### Added — headless spreadsheet hooks

Six new hooks in React, with mirrored API surfaces in Vue (composable) and
Angular (signal-based factory):

- **`useInlineEdit`** / **`createInlineEdit`** — start/commit/cancel cell
  editing. Honors column `editable` (boolean or per-row predicate) and
  `valueParser` validation. Returns `getEditorProps` for spreading onto your
  input element (Enter commits, Escape cancels).
- **`useRangeSelection`** / **`createRangeSelection`** — Excel-style anchor +
  focus range. `isInRange`, `extendRange`, `selectAll`, `getRangeRows`,
  `getRangeCells`. Foundation for fill and clipboard.
- **`useFillHandle`** / **`createFillHandle`** — drag-to-fill. Type-compatible
  fill via core's `applyFillValues`. Numeric series, date series, and
  copy-string semantics out of the box.
- **`useCellClipboard`** / **`createCellClipboard`** — TSV copy/cut/paste
  round-trippable through Excel and Google Sheets. Honors `clipboardFormatter`
  for copy and `valueParser` for paste validation.
- **`useUndoRedo`** / **`createUndoRedo`** — wraps your `onCellEdit` with an
  undo/redo history stack. Pair with `useInlineEdit` / `useFillHandle` /
  `useCellClipboard` for spreadsheet-style undo across all of them.
- **`useGridFocus`** / **`createGridFocus`** — keyboard navigation. Arrow,
  Tab, Enter, Home, End, PageUp, PageDown, with Shift+Arrow extending the
  range when paired with `useRangeSelection`.

```tsx
// React example — combine all six on a plain shadcn-style table:
const grid = useHeadlessGrid({ columns, data, getRowId: (r) => r.id });
const range = useRangeSelection({ rowCount: grid.rows.length, colCount: grid.columns.length });
const undo = useUndoRedo({ onCellValueChanged: applyEdit });
const edit = useInlineEdit({ columns, getRowId: (r) => r.id, onCellEdit: undo.onCellValueChanged });
const fill = useFillHandle({ rangeSelection: range, rows: grid.rows, columns, onFillCells });
const clipboard = useCellClipboard({ rangeSelection: range, rows: grid.rows, columns, onCellEdit });
const focus = useGridFocus({ rowCount: grid.rows.length, colCount: grid.columns.length, rangeSelection: range });
```

See the [`SpreadsheetDemo` Storybook story](packages/react-radix/src/OGrid/SpreadsheetDemo.stories.tsx)
for ~200 lines of full integration code, copy-pasteable as a starter template.

### Added — tooling + quality

- `sync:theme:check` runs in CI on every push. Theme drift across core
  SCSS / Vue CSS / JS CSS now fails the build instead of silently shipping.
- `publish.yml` no longer fails when versions were pre-bumped locally —
  the "Create git tag" step skips the no-op commit and tolerates re-runs.

### Changed (non-breaking)

- React's existing chrome-coupled `useFillHandle` is renamed to
  `useFillHandleInternal`. The public `useFillHandle` name now resolves to
  the new headless hook. Same for Vue. Internal consumers of the chrome
  primitive update automatically; nobody outside OGrid was using it.

### Server-side parity for headless hooks

- React `useHeadlessGrid` supports `dataSource` (server-side mode), worker
  sort, and Excel-like sortVersion tracking — feature-parity with `<OGrid>`.
- Vue and Angular `useHeadlessGrid` are still client-side-only in 2.9.0;
  server-side parity for those frameworks lands in 2.9.x.

### Deferred (post-2.9.0)

- Vue + Angular Storybook combo demos (React combo is the canonical demo).
- Dedicated docs-site `/spreadsheet-hooks` section.
- Arc consumer page migrations as case study (planned as a follow-up PR).

## [2.8.1] - 2026-04-26

The "make OGrid feel modern + go headless" release. Everything is additive on the API side — existing apps keep working without changes; opt into the new bits as you go. A handful of visual defaults shift (primary color, radius) but consumers using the shadcn preset or their own theme overrides won't notice.

### Added — headless API

- **Headless data hook across React, Vue, and Angular** — same shape, framework-native primitives:
  - `useHeadlessGrid()` in `@alaarab/ogrid-react` + `@alaarab/ogrid-react-radix` (React hook)
  - `useHeadlessGrid()` in `@alaarab/ogrid-vue` + `@alaarab/ogrid-vue-radix` (Vue composable, returns refs/computeds)
  - `createHeadlessGrid()` in `@alaarab/ogrid-angular` + `@alaarab/ogrid-angular-radix` (factory returning Angular signals)

  Pure data layer: returns sort/filter/paginate state + sorted rows + cell-value resolver + minimal Set-based row selection, without imposing any chrome. Render with shadcn `<Table>`, plain HTML, Material `<mat-table>`, your own component — anything. The existing `<OGrid>` component continues to work unchanged on every framework. The headless API is parallel, additive, and unblocks shadcn-native consumers (like Arc) without forcing a migration on existing Fluent/Material consumers.

  39 tests across the three frameworks (13 each) confirm behavior parity: pagination, sort cycling, multi-select filters, page-1 reset on filter/sort change, cell-value resolution honoring `valueGetter`, reactive updates when input data changes. Storybook stories ship in `react-radix`, `vue-radix`, and `angular-radix` showing plain-HTML rendering, shadcn-style chrome, and filter integration.

  ```ts
  // React / Vue (composable)
  const grid = useHeadlessGrid({ columns, data, getRowId: (r) => r.id });

  // Angular (factory)
  grid = createHeadlessGrid({ columns, data, getRowId: (r) => r.id });
  ```

### Added — theming

- **`preset-shadcn.css` for `@alaarab/ogrid-react-radix`** — one import maps every `--ogrid-*` token to its shadcn equivalent so OGrid inherits the host app's palette, radius, font, and focus ring automatically. Drops the need for hand-authored `[data-theme="dark"]` override blocks. Consumes `--background`, `--foreground`, `--card`, `--card-foreground`, `--muted`, `--accent`, `--primary`, `--border`, `--ring`, `--radius`, `--font-sans`. Uses `color-mix(in oklch, ...)` for derived states (selected/hover/range) so they auto-tint to the host's primary/ring hue.
  ```ts
  import "@alaarab/ogrid-react-radix/styles/index.css";
  import "@alaarab/ogrid-react-radix/styles/preset-shadcn.css";
  ```
- **New theming tokens** — `--ogrid-radius`, `--ogrid-radius-sm`, `--ogrid-radius-lg`, `--ogrid-radius-xl`, `--ogrid-radius-full`, `--ogrid-font`, `--ogrid-ring`. Override `--ogrid-radius` once and every corner in OGrid scales (sm/lg/xl are calc'd from the base). Override `--ogrid-font` to re-skin the type stack. `--ogrid-ring` is a dedicated focus-ring color that defaults to `--ogrid-accent`.
- **`.dark` class now activates dark mode** (Tailwind v3+ / shadcn convention). The explicit-dark rule is `:where([data-theme="dark"], .dark)`. Apps that toggle dark mode via a `.dark` class on `<html>` get OGrid dark mode for free — no `data-theme` bridging required.
- **`.light` class now opts out of auto-dark.** The `prefers-color-scheme: dark` auto-rule is now `:where(:root:not([data-theme="light"]):not(.light))`. Apps in deliberate light mode on a dark-OS machine can put `.light` on the root (or `[data-theme="light"]`) and OGrid follows.
- **Tabular numerics + OpenType features** are now on by default. Adds `font-variant-numeric: tabular-nums` and `font-feature-settings: "tnum" 1, "ss01" 1, "cv11" 1` to the `.dataTable` (React) / `.ogrid-table` (Vue, JS) selectors so digits align in columns. Opt out with `font-variant-numeric: normal` on a wrapper if non-tabular reads better.

### Added — tooling

- **`npm run sync:theme`** regenerates Vue and JS plain-CSS theme files from the canonical `packages/core/src/styles/_ogrid-theme.scss`. CI can gate drift with `npm run sync:theme:check` (exits non-zero if files are out of sync). Eliminates the three-way hand-edit dance that caused two drift bugs during the 2.8.x cycle.

### Changed

- **All hardcoded `border-radius` values across `react-radix`, `react-fluent`, and `vue-radix` are now `var(--ogrid-radius{,-sm,-lg,-xl,-full}, <fallback>)`**. Override `--ogrid-radius` to scale every corner.
- **Default `--ogrid-radius` bumped 4px → 6px.** Modern spec; matches shadcn's typical `--radius: 0.5rem` ballpark. Override via `--ogrid-radius` to restore prior corners.
- **Default `--ogrid-primary` reset to neutral grey** (`oklch(0.55 0 0)` light / `oklch(0.7 0 0)` dark). Previously was Microsoft-blue `#0078d4`. Hosts setting their own primary via theme override or the shadcn preset are unaffected; hosts relying on the default get a neutral that doesn't fight the host palette.
- **Theme stylesheet documentation updated** in `_ogrid-theme.scss`, `vue/src/styles/ogrid-theme.css`, and `js/styles/ogrid.css` to describe all four activation paths (auto via `prefers-color-scheme`, explicit `[data-theme="dark"]`, explicit `.dark`, opt-out via `.light`/`[data-theme="light"]`).

### Removed (breaking — but had no internal-consumer impact)

- Legacy alias variables `--ogrid-selection`, `--ogrid-bg-range`, `--ogrid-bg-selected`, `--ogrid-loading-bg`. Use canonical names `--ogrid-selection-color`, `--ogrid-range-bg`, `--ogrid-selected-row-bg`, `--ogrid-loading-overlay`. All internal Angular/Vue/Docs uses have been migrated.

## [2.6.1] - 2026-03-10

### Added

- **Playwright browser smoke gate in main CI** - The main `CI` workflow now stays fast and runs `npm run test:e2e:smoke` on every push and pull request. The smoke suite covers render, sorting, filtering, and inline editing across React Radix, Angular Material, Vue Vuetify, and vanilla JS.
- **Full Playwright matrix workflow** - New `Playwright Matrix` GitHub Actions workflow runs the shared browser suite across all 10 example apps via manual dispatch.
- **Missing framework projects added to Playwright** - Angular Radix, Angular PrimeNG, and Vue PrimeVue now participate in the main Playwright config instead of living outside the browser harness.
- **Browser support and release docs** - Added a docs page that explains smoke coverage versus full-matrix coverage, plus a root `RELEASE.md` that documents the publish rehearsal and release path.

### Changed

- **Browser verification contract is now explicit** - The repository now has dedicated commands for the main smoke gate (`npm run test:e2e:smoke`), the docs homepage check (`npm run test:e2e:docs`), and the full example-app matrix (`npm run test:e2e:matrix`).
- **Heavy CI moved out of the default push path** - The full multi-Node build-and-test pass now lives in a manual `Full Verification` workflow so frequent pushes do not pay the full release-readiness cost.
- **README and docs coverage claims updated** - Public and contributor-facing docs now describe the real browser verification split instead of treating browser coverage as an informal or package-by-package assumption.

## [2.5.8] - 2026-03-04

### Added

- **Premium input editors** - Five optional cell editors with zero bundle impact: `DatePickerEditor`, `RatingEditor`, `ColorPickerEditor`, `SliderEditor`, `TagsEditor`. Available as separate packages for React, Angular, Vue, and vanilla JS. All use `cellEditorPopup: true` and theme via OGrid CSS variables.
  - `@alaarab/ogrid-react-inputs`, `@alaarab/ogrid-angular-inputs`, `@alaarab/ogrid-vue-inputs`, `@alaarab/ogrid-js-inputs`
  - `@alaarab/ogrid-inputs` — headless utilities (calendar, rating, color, slider, tags) shared across framework packages
- **`handleBooleanCellPointerDown` utility** - Extracted the repeated checkbox pointerdown pattern (stopPropagation + select cell) into a shared utility in `@alaarab/ogrid-core`. All 9 UI packages and vanilla JS use it.
- **`estimateHeaderMinWidth` utility** - New function in `@alaarab/ogrid-core` that estimates the minimum column width needed to show a header name without truncation. Used by React, Vue, Angular, and JS layout calculations.
- **E2E tests for fill handle type protection** - Playwright tests verifying that dragging across incompatible column types (text → richSelect, date → boolean) leaves target cells unchanged. Covers React, Angular, and Vue.
- **MCP package test suite** - 42 tests covering search indexing, doc parsing, category filtering, code block extraction, and version detection. The MCP package previously had zero tests.
- **Storybook premium inputs stories** - `PremiumInputs.stories` added to all 9 UI packages (React x3, Angular x3, Vue x3) showing all 5 editors in a grid context.
- **Angular Storybook parity** - Angular Storybook stories updated across all 3 packages to match React story coverage.

### Fixed

- **Checkbox click selection flicker** - Clicking a boolean checkbox no longer briefly selects the next cell. Replaced the `setTimeout`-based commit-then-restore pattern with a `skipAdvance` option on `commitCellEdit`. Affects all frameworks.
- **Drag-select origin cell flicker** - Starting a click-drag selection no longer briefly shows the old active cell outline on the origin cell. Drag attributes are now applied synchronously on pointerdown instead of via `setTimeout`. Affects React, Vue, Angular, and JS.
- **Inline cell editor overflow** - The inline editor no longer bleeds into adjacent columns. Editor cell container changed from `overflow: visible` to `overflow: hidden` across all frameworks.
- **Column headers truncating with ellipsis** - Columns like "Department" and "Rating" no longer show as "Depart..." by default. Column minimum width is now estimated from header text length at initialization using `estimateHeaderMinWidth`.
- **Grid empty space below rows** - When fewer rows are displayed than the grid's allocated height, the grid body now collapses to the height of actual content. `flex: 1; min-height: 0` is only applied when the `[data-virtual-scroll]` attribute is present. Affects all frameworks.
- **Leftmost cell double border** - The first column no longer shows a double border on its left edge. Added `border-left: none` on the first `th`/`td` in each row across all framework table styles.

### Changed

- **Default date editor uses text input** - The built-in `'date'` cell editor now renders `<input type="text">` with a `YYYY-MM-DD` placeholder instead of the native date picker. Premium `DatePickerEditor` from the inputs packages provides the full calendar UI.
- **Vue `renderDatePicker` callback removed** - The `createInlineCellEditor` factory no longer accepts `renderDatePicker`. The `renderCheckbox` callback remains.

## [2.5.7] - 2026-03-04

### Added

- **Fill handle type protection** - Fill handle now blocks dragging values across incompatible column types (e.g., text onto a color picker or rating cell). New `areFillCompatible()` utility in core. All frameworks get this automatically.
- **Boolean column in demo data** - Added `active` boolean column to shared demo data for checkbox testing.

### Fixed

- **Checkbox alignment** - Boolean cells no longer force center justification. Checkboxes align naturally like other cell content. Fixed across all 10 UI packages (React x3, Angular x3, Vue x3, JS).
- **Checkbox click behavior** - Clicking the cell area around a checkbox no longer causes unexpected active cell movement. Added `onPointerDown` stop propagation.
- **Hero text wrapping** - Fixed words breaking mid-word on the docs site hero ("spreadshee t.", "compromis es."). Added `word-break: normal` and `hyphens: none`.

### Changed

- **Docs hero visual polish** - Reduced top padding, adjusted dark theme gradients, thinned "Zero compromises." weight, added right-edge fade mask on hero grid.

## [2.5.6] - 2026-03-03

### Added

- **Live data demo** - Real-time stock ticker on docs front page using an actual OGrid instance with 18 ticking stocks, green/red cell styles, sector filtering, sorting, and status bar
- **Cinematic docs redesign** - Animated grid background, scroll reveal animations, section textures, micro-interactions, feature bento grid, epic CTA section
- **Density scaling for editors** - Inline cell editors now scale with compact/normal/comfortable density via CSS vars (`--ogrid-cell-padding-vertical`, `--ogrid-cell-padding-horizontal`, `--ogrid-cell-font-size`). All React, Vue, and Angular editors affected.
- **Excel-like sort snapshot** - Cell edits no longer instantly reorder sorted rows. Rows stay in place until an explicit re-sort. Uses `sortVersion` counter across React, Angular, Vue, and JS.

### Fixed

- **Header menu layout shift** - 3-dot column menu no longer pushes the sort arrow when appearing. Changed from `display: none/flex` to `visibility: hidden/visible` with `flex-shrink: 0` across all 10 UI packages (React x3, Angular x3, Vue x3, JS).
- **Version sync** - Core was at 2.5.6 while all other packages were at 2.5.5, causing npm to install stale registry copies instead of workspace links. All 22 packages now synced at 2.5.6.

### Changed

- **Vue inline editor padding** - Updated from hardcoded `padding: '0 2px'` to density-aware CSS vars with fallbacks

## [2.5.4]  -  2026-03-02

### Added

- **Type-safe fill and paste tests**  -  12 new integration tests verifying that fill handle and clipboard paste respect column types (numeric, boolean, date). Invalid values are silently rejected.
- **Missing documentation pages**  -  Added 8 feature pages (column reordering, column types, cell references, mobile touch, virtual scrolling, responsive columns, performance), 3 guide pages (accessibility, MCP server, MCP live testing), and 6 API component pages to the docs sidebar.

### Changed

- **Boolean checkbox single-click toggle**  -  Boolean cells now render an enabled checkbox that toggles on single click, instead of requiring double-click to enter edit mode. Read-only columns keep the disabled checkbox. Affects all 10 UI packages (React 3, Angular 3, Vue 3, JS 1).
- **Date editor uses text input**  -  Date cell editors now use a plain text input for Excel-like UX (type the date directly) instead of the native browser date picker, which had confusing month-selection and highlight behavior. Affects all frameworks.

### Fixed

- **Select/richSelect dropdown not closing on scroll**  -  Fixed scroll close detection in Angular, Vue, and JS inline cell editors. The selector was using `.ogrid-table-wrapper` (a CSS module class that compiles to a hash) instead of the stable `data-ogrid-scroll-container` attribute. React was already fixed; Angular, Vue, and JS are now consistent.
- **Editor not closing when clicking other cells**  -  Open inline editors (select, text, date) now close when clicking a different cell, matching Excel behavior. Affects all 4 frameworks.
- **Fluent body cell font size**  -  Normalized from 12px to 13px to match Radix and other packages.
- **Active/editing cell z-index**  -  The `<td>` containing the active or editing cell is now elevated via `z-index: 2` so the cell outline paints above adjacent cells on hovered rows. Affects all frameworks.
- **OGridLayout border color**  -  Changed fallback from `#e0e0e0` to `rgba(0, 0, 0, 0.12)` for consistency with framework defaults.
- **Header menu/filter trigger visibility**  -  Filter and menu trigger buttons now hide by default and appear on column header hover (hover-capable devices only). Always visible on touch devices and when a filter is active.
- **Row number cell background**  -  Row number cells now maintain their header-like background during row hover and selection states.

---

## [2.5.1]  -  2026-03-01

### Fixed

- **Select/richSelect editor clipped by CSS containment**  -  Fixed dropdown disappearing when clicking select-type cells. The root cause was `contain: content` on grid cells, which clips all descendants (including `position: fixed` elements). Active/editing cells now set `contain: none` to allow dropdown overflow. Affected all frameworks: React (Material, Radix, Fluent), Angular, Vue, JS.
- **Portal dropdown to document.body**  -  Select and richSelect editor dropdowns are now portaled to `document.body` via `createPortal` when using fixed positioning, fully escaping the table's containment and stacking context hierarchy (React).

---

## [2.5.0]  -  2026-02-28

### Added

- **Responsive column hiding**  -  New `responsiveColumns` prop on OGrid enables automatic column hiding based on container width. Columns with `responsivePriority` (0 = highest) are progressively hidden as the container narrows below configurable breakpoints (default: 576/768/992/1200px). `required` columns are never hidden. Supported across all 14 packages (React 3, Angular 3, Vue 3, JS 1). Core utility `getResponsiveHiddenColumns()` is framework-agnostic and can be used standalone.
- **Responsive pagination layout**  -  Pagination controls stack vertically with centered navigation on narrow viewports (< 576px) across all UI packages (React, Angular Material/PrimeNG/Radix, Vue, JS).
- **Mobile touch support**  -  Migrated all drag interactions from Mouse Events to the Pointer Events API (`pointerdown`, `pointermove`, `pointerup`), unifying mouse, touch, and pen input across all 14 packages (React, Angular, Vue, JS). Affected interactions: cell drag-selection, fill handle drag-to-fill, column resize, and column reorder. Added `touch-action: none` CSS on interactive handles to prevent browser default gestures during drag. Added `@media (pointer: coarse)` rules to increase touch target sizes on touch devices (fill handle 7px to 14px, resize handle 8px to 16px).
- **Formula engine subpath export**  -  `@alaarab/ogrid-core/formula` subpath export for tree-shaking formula engine code separately.
- **Bundle size optimizations**  -  Improved tree-shaking externals and subpath exports across all packages.

### Fixed

- **Inline formula editing**  -  Fixed cell reference insertion during formula editing and formula bar helpers.
- **Select editor highlight**  -  Select and rich-select editors now highlight the current cell value when opened, instead of always defaulting to the first option (React, Vue)
- **Arrow keys during editing**  -  Arrow keys no longer navigate away from the cell while actively editing text; they now move the cursor within the editor as expected (React, Angular, Vue, JS)
- **Row number column resize**  -  The row number column (`cellReferences` mode) is now resizable via drag, matching the behavior of regular columns (React, Angular, Vue, JS)
- **Boolean cell display**  -  Boolean columns now render a disabled checkbox instead of "True"/"False" text in display mode (React, Angular, Vue, JS)
- **Column header menu toggle**  -  Clicking the 3-dot menu button again now closes the menu instead of re-opening it (React, Vue)
- **Select/richSelect editor on scroll**  -  Select and rich-select editors now close when the grid scrolls, preventing dropdown drift from its anchor cell
- **Multiselect filter font size**  -  Reduced multiselect filter option font size from 14px to 13px for better density

### Changed

- **Responsive column logic deduplicated**  -  Shared responsive column utilities moved to core, reducing duplication across all framework packages.

---

## [2.4.0]  -  2026-02-27

### Added

**Formula engine  -  145 built-in functions** (up from 39 in 2.2.0):
- **Phase 1 (54 functions):** `ROUNDUP`, `ROUNDDOWN`, `INT`, `TRUNC`, `PRODUCT`, `SUMPRODUCT`, `MEDIAN`, `LARGE`, `SMALL`, `RANK`, `SIGN`, `LOG`, `LN`, `EXP`, `PI`, `RAND`, `RANDBETWEEN`, `FIND`, `SEARCH`, `REPLACE`, `REPT`, `EXACT`, `PROPER`, `CLEAN`, `CHAR`, `CODE`, `TEXT`, `VALUE`, `TEXTJOIN`, `IFNA`, `IFS`, `SWITCH`, `CHOOSE`, `XOR`, `HLOOKUP`, `XLOOKUP`, `DATE`, `DATEDIF`, `EDATE`, `EOMONTH`, `WEEKDAY`, `HOUR`, `MINUTE`, `SECOND`, `NETWORKDAYS`, `SUMIFS`, `COUNTIFS`, `AVERAGEIFS`, `ISBLANK`, `ISNUMBER`, `ISTEXT`, `ISERROR`, `ISNA`, `TYPE`, `#NUM!` error type
- **Phase 2 (52 functions):** `PMT`, `FV`, `PV`, `NPER`, `RATE`, `NPV`, `IRR`, `SLN`, `STDEV`/`STDEV.S`, `STDEVP`/`STDEV.P`, `VAR`/`VAR.S`, `VARP`/`VAR.P`, `CORREL`, `PERCENTILE`/`PERCENTILE.INC`, `QUARTILE`/`QUARTILE.INC`, `MODE`/`MODE.SNGL`, `GEOMEAN`, `HARMEAN`, `INDIRECT`, `OFFSET`, `ADDRESS`, `ROW`, `COLUMN`, `ROWS`, `COLUMNS`, `SEQUENCE`, `TRANSPOSE`, `MMULT`, `MDETERM`, `MINVERSE`, `MROUND`, `QUOTIENT`, `COMBIN`, `PERMUT`, `FACT`, `GCD`, `LCM`, `DAYS`, `DAYS360`, `ISOWEEKNUM`, `YEARFRAC`, `DATEVALUE`, `TIMEVALUE`, `TIME`, `WORKDAY`, `WORKDAY.INTL`, `DOLLAR`, `FIXED`, `T`, `N`, `FORMULATEXT`, `ISODD`, `ISEVEN`, `ISFORMULA`, `ISLOGICAL`, `ISNONTEXT`, `ISREF`
- **Phase 3 (named ranges, auditing, cross-sheet):** `defineNamedRange` / `removeNamedRange`, `getPrecedents` / `getDependents` / `getAuditTrail`, cross-sheet references (`=Sheet2!A1`, `='Sheet Name'!B2:C5`), formula-aware clipboard + fill handle + CSV export
- **Phase 4 (Excel-like UI):** Formula bar (`[Name Box][fx][Input]`), cell reference highlighting (`FormulaRefOverlay`), sheet tabs (`SheetTabs`), `ISheetDef` type  -  all 4 frameworks (React, Angular, Vue, JS)
- **Vue + Angular formula bar parity**  -  `SheetTabsComponent` and `FormulaRefOverlayComponent` ported to `@alaarab/ogrid-angular` (all 3 Angular UI packages) and `@alaarab/ogrid-vue` (all 3 Vue UI packages)
- Storybook `Formulas` stories for React Fluent and React Material packages

**MCP (`@alaarab/ogrid-mcp`):**
- **Documentation server**  -  `search_docs`, `list_docs`, `get_docs`, `get_code_example`, `detect_version` tools; `ogrid://quick-reference` and `ogrid://docs/{path}` resources; docs bundled for zero-config `npx @alaarab/ogrid-mcp` usage
- **Live Testing Bridge**  -  `npx @alaarab/ogrid-mcp --bridge` starts an HTTP server (port 7890, localhost-only) that running OGrid instances connect to; new tools: `list_grids`, `get_grid_state`, `send_grid_command`; `bridge-client` browser-safe entry point: `@alaarab/ogrid-mcp/bridge-client`
- **Bridge wired into all 10 example apps**  -  React (Radix, Fluent, Material), Angular (Material, PrimeNG, Radix), Vue (Vuetify, PrimeVue, Radix), and Vanilla JS; each example connects with its own `gridId` and full `getSort`/`getFilters` state reporting where the API is available
- **`getSort` and `getFilters` callbacks** added to `ConnectGridOptions`  -  bridge now reports active sort model and filter model on every state push; React and JS examples use `api.getColumnState()` for live state; Angular/Vue examples default to empty (no api ref in template-binding pattern)
- **AG Grid migration prompt**  -  `ogrid://migration-guide` resource and `migrate-from-ag-grid` prompt
- **`--version` / `-v` flag**  -  `npx @alaarab/ogrid-mcp --version` prints the installed version
- Documentation: `guides/mcp.mdx` (editor setup guide) and `guides/mcp-live-testing.mdx` (bridge guide)
- 4,189 tests across 14 packages (424 new formula + date tests added this cycle)

### Changed
- **Cross-framework UI deduplication**  -  `PaginationControlsBase` and `ColumnChooserContent` extracted to `@alaarab/ogrid-react`; `createBaseFilterRenderers` factory shared by Radix and Material; `getColumnHeaderMenuProps` utility eliminates 18-prop spread; `BaseColumnHeaderMenuComponent` abstract class shared by all 3 Angular UI packages (~170 lines removed)
- **`createGridDataAccessor` extracted to core**  -  shared by React/Angular/Vue/JS formula integrations
- **Formula bar utilities extracted to core**  -  `processFormulaBarCommit`, `deriveFormulaBarText`, `FORMULA_BAR_CSS`, `FORMULA_REF_COLORS` centralized in `@alaarab/ogrid-core`
- **Jest config optimization**  -  `isolatedModules: true` across all 14 packages; `maxWorkers: 4` caps memory at ~1.2 GB

### Fixed
- **Date cell editor empty / wrong date**  -  `<input type="date">` requires `YYYY-MM-DD`; ISO strings now truncated to first 10 chars on editor open (React, Vue, Angular). `toLocaleDateString()` now passes `{ timeZone: 'UTC' }` to prevent UTC-midnight dates shifting one day backward in negative-offset timezones
- `PROPER` now correctly lowercases remaining characters
- `VALUE` now correctly converts percentage strings (`"75%"`  to  `0.75`)
- Angular `OGridService` and Vue `useOGrid` now auto-wire formula engine props (parity with React)
- Angular `types/index.ts` re-exports formula types (`IFormulaFunction`, `IRecalcResult`, `IGridDataAccessor`, `IAuditEntry`, `IAuditTrail`)
- Column autosize header measurement includes `<th>` border widths for correct `border-box` sizing
- Date inline editor commits on Enter/blur (was silently discarding edits in React and Vue)
- Formula bar double-`=` bug  -  `deriveFormulaBarText` was prepending a second `=` to formula strings
- Formula `#ERROR!` on re-entering a formula via the bar  -  downstream consequence of the double-`=` bug
- Formula cache miss for `undefined` computed values  -  `values.has(key)` replaces `values.get(key) !== undefined`

---

## [2.3.0]  -  2026-02-24

### Added
- **Excel-style cell references** (`cellReferences` prop) across all 4 frameworks  -  column letter headers (A, B, C…), row numbers in leftmost column, name box in toolbar showing the active cell reference (e.g., "A1"). Enabling `cellReferences` implies `showRowNumbers`. `indexToColumnLetter` and `formatCellReference` utilities in `@alaarab/ogrid-core`.
- Cell references Storybook stories and feature documentation page.
- **PageDown/PageUp keyboard navigation** across all frameworks  -  jumps one visible page of rows at a time, clamped to valid row bounds.
- Performance Storybook stories (large dataset rendering benchmarks).
- Documentation polish and feature page updates.

### Fixed
- Cross-framework parity: `scrollToRow` alignment options, PageDown NaN guard when row count is zero, Angular Delete key handler refactored to match React/Vue behavior.
- JS package clipboard paste during active cell edit.
- Storybook story parity across React UI packages.

---

## [2.2.0]  -  2026-02-24

### Added
- **CSS containment** (`contain: content`) on body cells for reduced paint scope; `contain: none` on pinned columns to preserve `position: sticky`; `content-visibility: auto` on non-virtual rows for off-screen skipping.
- **Column virtualization**  -  opt-in via `virtualScroll: { columns: true, columnOverscan: 2 }`. Core utilities: `computeVisibleColumnRange()` and `partitionColumnsForVirtualization()` (returns `IVisibleColumnRange`). Off-screen columns replaced with spacer `<td>` elements on left and right. Works alongside row virtualization.
- **Web Worker sort/filter**  -  opt-in via `workerSort: true | 'auto'`. Core exposes `processClientSideDataAsync()` which offloads sort+filter to an inline Blob URL worker. Falls back to synchronous path when: a custom `compare` function is used, `people` filters are active, or the Worker API is unavailable. `terminateSortFilterWorker()` for cleanup on unmount.

### Fixed
- Column pinning initialization across all frameworks (pinned columns were not applying sticky positioning on first render).

---

## [2.1.15]  -  2026-02-24

### Added
- **Double-click column resize auto-fit** across all 10 UI packages (React x3, Angular x3, Vue x3, JS)  -  Excel-like auto-size to content on double-click of resize handle.
- Core `measureColumnContentWidth` utility: expands overflow-hidden headers and measures body cells via `position:absolute; width:max-content`.
- 25 new tests (core autosize, React/Vue double-click resize). **2,882 tests** across 14 packages.

### Fixed
- React "Maximum update depth exceeded" during column resize  -  round container width, serialize overridesKey for `useLayoutEffect` deps.
- Remove 16px empty space below last grid row on docs pages (Docusaurus global `table { margin-bottom }` override).

### Changed
- Redesigned docs CTA section: replaced 10-package grid with 4 framework cards.

---

## [2.1.11–2.1.13]  -  2026-02-23

### Added
- `role="grid"` on table element across all frameworks (React, Angular, Vue, JS).
- `aria-selected` on selected rows across all frameworks.
- `jest-axe` accessibility tests for React Fluent (22 tests) and Material (23 tests).
- Resize handle ARIA attributes (`role="separator"`, `aria-orientation`) in Fluent.
- `validateVirtualScrollConfig()` dev-mode warning, wired into all frameworks.

### Fixed
- Reverted scroll architecture changes from 2.1.11 that caused horizontal scroll locking (`overflow:clip` on tableWidthAnchor).
- Removed double horizontal scrollbar on docs grids (Docusaurus global `table { overflow: auto }` override).
- Clipped last column resize handle overhang creating 3px right gap via `overflow-x:clip` on table wrapper.

### Changed
- Centralized z-index values via CSS custom properties (`--ogrid-z-*`) across all 6 CSS files.
- Memoized Angular `DataGridStateService.getState()`  -  34 stable closures replace inline arrows.

### Performance
- Pre-compute lowercase/numeric sort keys in `processClientSideData` (like date cache).

---

## [2.1.9–2.1.10]  -  2026-02-22

### Fixed
- **Drag selection border gaps**  -  replaced per-cell inset box-shadows with a single overlay div positioned over the entire selection range during drag.
- Hide active cell outline during drag selection.
- Hide MarchingAntsOverlay selection border during drag (anchor cell green SVG border was persisting).
- **CSS module class name collisions**  -  react-fluent and react-radix produced identical class names; switched to `postcssModules` with package-specific `generateScopedName` patterns (`ogrid-fluent__*`, `ogrid-radix__*`).
- Restored CSS auto-import banner in react-fluent so consumers get styles automatically.
- `ResizeObserver` -> `useLayoutEffect` infinite loop during column resize.

---

## [2.1.6–2.1.8]  -  2026-02-21

### Fixed
- **Infinite re-fetch loop**  -  inline `dataSource` objects caused `useEffect` to re-fire every render. Stabilized via `useLatestRef` for `dataSource`, `onError`, and `onFirstDataRendered` callbacks.
- **Cascading re-renders from consumer callbacks**  -  `OGrid` now uses `useLatestRef` for `onCellValueChanged`, `getRowId`, `onUndo`, `onRedo`, `onColumnOrderChange` so inline functions don't trigger full grid re-renders.
- **Cell edit selection desync on Enter**  -  fixed across React, Angular, and Vue.
- `peopleSearch` dependency array in `useDataGridState`.

### Changed
- Extracted `isColumnEditable()` and `buildCellIndex()` helpers to core (dedup 4+ files).
- Removed auto dark mode CSS from all packages. Canonical dark mode now uses `:where()` zero-specificity defaults in `core/_ogrid-theme.scss`.
- Dark mode activates via `@media (prefers-color-scheme: dark)` or `[data-theme="dark"]` on any ancestor.
- Auto-import extracted CSS in react-radix and react-fluent bundles (consumers no longer need manual CSS import).

---

## [2.1.5]  -  2026-02-20

### Fixed
- Material grid CSS injection  -  replaced separate `.css` file with self-injecting `DataGridTable.styles.ts` so consumers don't need a separate CSS import.

---

## [2.1.4]  -  2026-02-20

### Performance
- **tsup bundling**  -  migrated all 13 packages from raw `tsc` to tsup (esbuild): single bundled JS file per package instead of 40+ individual files.
- **Material Emotion elimination**  -  replaced MUI `<TableRow>/<TableCell>/<Box>` in DataGridTable body with native `<tr>/<td>/<div>` + CSS classes, eliminating ~1,000 Emotion CSS-in-JS resolutions per render.

### Changed
- Fixed `export *` anti-pattern in all 8 UI packages with explicit named re-exports for proper tree-shaking.
- Bundled `@alaarab/ogrid-core` into react and js packages via `noExternal`.
- Updated `moduleResolution` from `"Node"` to `"Bundler"` across all packages.
- Added MUI theme CSS variables (`--ogrid-paper-bg`, `--ogrid-primary`, `--ogrid-selection-bg`) to `MuiThemeContainer`.

---

## [2.1.3]  -  2026-02-20

### Fixed
- Material `OGrid.tsx` replaced with `createOGrid()` factory to eliminate missing-prop bugs (was missing `onSetVisibleColumns`).
- Material double horizontal scrollbar  -  replaced `MUI TableContainer` with plain `<div>`.
- Material sticky headers now use opaque `var(--ogrid-header-bg)` instead of semi-transparent `action.hover`.
- Column visibility resetting to 0 on refresh when `columns=[]` on first render then populated later.
- Docs CSS: `.live-demo__content overflow:auto` -> `visible` (was breaking sticky headers), scoped global `table th` styles to `.markdown` only.

---

## [2.1.0]  -  2026-02-20

### Added
- **stickyHeader and fullScreen props** across all 14 packages.
- **Pinned column shadows**  -  border + box-shadow replaces unreliable pseudo-elements.
- **Playwright E2E test suite**  -  208 tests across 4 framework families (React Radix, Angular Material, Vue Vuetify, Vanilla JS) covering 52 scenarios.
- Cell editor commit/cancel/blur/delete tests in React/Angular/Vue factories.
- Pinned column rendering tests and fullScreen interaction tests.
- **2,443 tests** passing across 14 packages (up from 2,028 in 2.0.8).

### Changed
- **Angular signal architecture** with `OnPush` change detection on every component.
- Decomposed React/Angular hooks into focused sub-hooks.
- New shared test factories for Angular (8 factories) and Vue (8 factories).
- ESLint flat config, shared Jest base config, CI and publish workflows.
- Husky pre-commit hooks and size-limit configuration.
- Dropped Node 18 from CI (Vite 6 requires Node 20+).
- Updated deps: Jest 30, Angular 21.1.5, Storybook 10.2.10, Turbo 2.8.10.

### Fixed
- Stabilized `useFilterOptions` and `useOGridDataFetching` to prevent infinite re-render loops (inline field arrays created new references every render).
- Angular PrimeNG pinned borders (wrong side + wrong color).

---

## [2.0.16–2.0.19]  -  2026-02-18

### Added
- **Virtualized MultiSelectFilterPopover**  -  `useListVirtualizer` hook renders only visible items + overscan buffer, fixing performance with 3,663+ filter options.

### Changed
- **Core algorithm extraction**  -  pure algorithms moved to `@alaarab/ogrid-core`: clipboard helpers, keyboard navigation, selection helpers, undo/redo stack. Angular/Vue/JS adopt shared utilities (~900 lines eliminated from Angular alone).
- Import chain enforced: all 9 UI packages import exclusively from their parent framework package, never directly from `@alaarab/ogrid-core`.
- Removed `freezeCols`/`freezeRows` from all packages (column pinning fully supersedes positional freeze).

### Fixed
- Filter popover transparent background in SPFx/portal contexts (explicit opaque background on `.filterPopover`).
- Column width shrinkage during server-side data transitions (measured widths used as `minWidth` floor).
- Virtual item height calculation in MultiSelect filter.
- Replaced Fluent `Spinner` with CSS-only spinners for SPFx portal compatibility (Fluent `Spinner` requires `FluentProvider` context unavailable in portals).

### Performance
- **Comprehensive optimization pass** across all 14 packages:
  - Angular: window event listeners and ResizeObserver run outside NgZone; `@let` in templates reduces 160+ redundant calls per render.
  - React: simplified memoization, RAF-debounced scroll-into-view, filter shallow-diff.
  - Vue: `shallowRef` + in-place mutation for row index map; split server-side fetch into `onMounted` + `watch`.
  - JS: `tbody` event delegation (O(1) vs per-cell listeners), incremental DOM patching with selection-only fast path.
  - Core: pre-cached date filter timestamps, single-pass `deriveFilterOptionsFromData`.

---

## [2.0.12]  -  2026-02-18

### Added
- `useDataGridTableOrchestration` hook for unified state management across DataGridTable implementations.
- Shared props interfaces for `PaginationControls` and `ColumnChooser`.
- `renderFilterContent` utility for streamlined filter rendering in `ColumnHeaderFilter`.
- Shared styles for DataGridTable in `_data-grid-table.scss`.

### Fixed
- Loading overlay collapsed when table has no data.
- Column pinning with dynamic state (use `pinning.pinnedColumns` instead of `col.pinned`).
- Fluent migrated from `DataGrid` to `Table` primitives, eliminating state management conflicts with OGrid hooks.
- Radix/Fluent menu handlers (mousedown click-outside was closing menu before `onClick` could fire on portal-rendered items).
- Material `border-collapse:collapse` breaks sticky positioning.

---

## [2.0.11]  -  2026-02-15

### Added
- Storybook configuration and stories for Angular and Vue packages.
- Value formatting for budget column in example OGrid components.
- Enhanced ColumnChooser and ColumnHeaderMenu components.

### Changed
- Cleaned up obsolete documentation files (OPTIMIZATIONS.md, progress reports).

---

## [2.0.9]  -  2026-02-13

### Added
- **Column Header Menu**  -  sort ascending/descending, clear sort, autosize this column, autosize all columns. Dynamic menu items based on current sort state with dividers between sections. Implemented across all 10 UI packages via shared `getColumnHeaderMenuItems()` core helper.

### Fixed
- Explicit core constant exports for Jest test resolution.
- Suppressed all React/Vue test warnings for clean CI output.
- ESLint globals in `jest.setup.js`.

### Changed
- Extracted Angular base classes: `ColumnHeaderFilter`, `ColumnChooser`, `PaginationControls` to deduplicate logic across UI packages.
- Extracted React `usePaginationControls` hook to deduplicate logic.

---

## [2.0.8]  -  2026-02-12

### Added
- **Angular Popover Cell Editor** for all 3 Angular UI packages (Material, PrimeNG, Radix).
- **Test factories**  -  factory-based testing infrastructure for Angular (8 factories, ~131 tests per UI package) and Vue (8 factories, ~100 tests per UI package).
- Shared Vue `MarchingAntsOverlay` and `StatusBar` components extracted to base package.
- **2,028 tests** across 14 packages (100% pass rate).

### Changed
- ~1,208 lines of code eliminated via deduplication (debounce to core, shared Vue components, shared constants, shared `dataGridViewModel`).
- Turbo cache optimized for 3-5x faster incremental builds.
- Radix UI and TanStack Virtual moved to peer dependencies (2.1MB + 60KB bundle savings).
- Column map caching with WeakMap (20% faster filtering).

---

## [2.0.5–2.0.7]  -  2026-02-12

### Added
- 7 new example apps (angular-radix/material/primeng, vue-radix/vuetify/primevue, js) with 20 npm scripts for running all variants.
- Shared Vue `useDataGridTableSetup` composable (dedup across 3 UI packages).
- Angular `BaseDataGridTableComponent` (39-46% reduction in UI package code).
- Angular `DataGridPinningState` and header menu state in `DataGridStateService`.
- Vue `useColumnPinning` and `useColumnHeaderMenuState` composables.
- Density prop support across Angular and Vue packages.
- React `useImperativeHandle` stabilized with `useLatestRef` (6 deps instead of 18).
- Architecture diagram as a React component (replaced Mermaid) on docs overview page.
- UI library selector added to LiveDemo StackBlitz demos.

### Fixed
- 8+ Vue-Radix DataGridTable template bugs.
- Fluent `@fluentui/react-icons` peer dep version (^2.0.417 nonexistent -> ^2.0.318).
- Angular grid-context-menu `effect()` listener accumulation memory leak.
- Angular null refs in destroy cleanup.
- Vue duplicate `cutRangeRef` allocation in `useClipboard`.

### Performance
- Core: replaced `Math.min/max` spread with loop (prevents stack overflow on large selections), column `Map` for O(1) lookup, pre-computed date timestamps in sorting.
- React: Map-based column order sorting (O(n log n) vs O(n^2 log n)).
- Angular: Map-based column order sorting in `DataGridStateService`.
- Vue: Map-based column order sorting, consolidated 26 `computed()` calls into 5 grouped objects.

### Changed
- Bumped all 3rd-party deps (Docusaurus 3.9.2, Fluent 9.73, MUI 7.3.8, TypeScript 5.9.3).
- Added `sideEffects` field to all publishable packages for tree-shaking.
- Extracted Angular inline styles to CSS (sidebar, ogrid-layout, marching-ants, empty-state).
- Resolved all ESLint warnings across 14 packages (0 errors, 0 warnings).
- **1,181 tests** passing across all 14 packages.

---

## [2.0.4]  -  2026-02-12

### Added
- **Angular packages**  -  3 new UI packages: `@alaarab/ogrid-angular-material`, `@alaarab/ogrid-angular-primeng`, `@alaarab/ogrid-angular-radix`. Angular v21 services with signals (`signal()`, `computed()`, `effect()`), standalone components with inline templates, zone-less by default.
- **Vue packages**  -  3 new UI packages: `@alaarab/ogrid-vue-vuetify`, `@alaarab/ogrid-vue-primevue`, `@alaarab/ogrid-vue-radix`. Vue 3 Composition API composables using `ref()`, `computed()`, `watch()`.
- **`@alaarab/ogrid-angular`**  -  Base Angular package with `OGridService` (signals-based orchestration), `DataGridStateService`, and shared components.
- **`@alaarab/ogrid-vue`**  -  Base Vue package with `useOGrid`, `useDataGridState`, and 27 composables.
- Expanded from **6 packages to 14 packages** (core, react, react-radix, react-fluent, react-material, angular, angular-material, angular-primeng, angular-radix, vue, vue-vuetify, vue-primevue, vue-radix, js).
- Angular/Vue tabs added to all feature doc pages.
- Framework showcase updated with all 10 UI packages.

### Changed
- Grew from 1,162 to 1,181 tests across the newly expanded 14-package monorepo.

---

## [2.0.3] – 2026-02-11

### Added

- **Column Reordering**  -  Drag-and-drop column reordering across all 12 packages. Pure TypeScript core utilities (`calculateDropTarget`, `reorderColumnArray`, `getPinStateForColumn`) with framework-specific hooks/services/composables/state classes. Respects pinning zones (left-pinned, unpinned, right-pinned). 5px drag threshold, 8px resize handle exclusion zone, RAF-throttled mouse tracking with visual drop indicator.
  - React: `useColumnReorder` hook (196 lines)
  - Angular: `ColumnReorderService` (injectable with signals)
  - Vue: `useColumnReorder` composable
  - JS: `ColumnReorderState` class (EventEmitter + RAF)
  - All 8 UI packages wired with drop indicators and `data-column-id` attributes

- **Virtual Scrolling**  -  Fixed row height virtual scrolling for large datasets across all 12 packages. Auto-enables at >100 rows with 5-row overscan. Core utilities (`computeVisibleRange`, `computeTotalHeight`, `getScrollTopForRow`) shared by Angular/Vue/JS. React uses `@tanstack/react-virtual`.
  - New `IVirtualScrollConfig` type: `{ enabled?, rowHeight?, overscan? }`
  - New `IOGridApi` methods: `scrollToRow(index, options?)` with `start`/`center`/`end` alignment
  - Spacer-row rendering (not absolute positioning) for consistent table layout

- **New `IOGridApi` methods**  -  `getColumnOrder()` and `setColumnOrder(order)` for programmatic column order control.

- **Docs: Column Reordering feature page**  -  `column-reordering.mdx` with 4 framework tabs (React, Angular, Vue, Vanilla JS).

- **Docs: Virtual Scrolling feature page**  -  `virtual-scrolling.mdx` with 4 framework tabs.

- **Docs: Landing page improvements**  -  Wider column widths for readability, toolbar with Export CSV / Select All / Clear Filters buttons, code preview tabs updated to show all 4 frameworks (React, Angular, Vue, Vanilla JS).

### Fixed

- **Vue: Row deselection in controlled mode**  -  `useRowSelection.updateSelection` now correctly mutates the controlled ref when provided, instead of silently no-op'ing. Deselection and "deselect all" now work in controlled mode.

- **Vue: Sidebar toggle/close reactivity**  -  `sideBarProps` in `useOGrid` now uses JS getters for `activePanel` and `isOpen`, so stored references to the sidebar object stay current after `toggle()`/`close()` calls.

- **Vue: `useDebouncedCallback` missing cancel/flush**  -  Added `.cancel()` and `.flush()` methods with new `DebouncedFn<T>` interface. Tests now properly `await nextTick()` before advancing fake timers (Vue's `watch` schedules callbacks as microtasks).

### Changed

- **1,162 tests** across 12 packages (Core: 237, JS: 241, React: 247, Radix: 92, Fluent: 92, Material: 92, Angular: 57, Angular Material: 9, Angular PrimeNG: 10, Vue: 65, Vue Vuetify: 10, Vue PrimeVue: 10). Up from 1,012 in v2.0.2.

---

## [2.0.0-beta] – 2026-02-11

### BREAKING CHANGES

- **Package renames for v2.0 multi-framework architecture:**
  | Old Package | New Package | Description |
  |-------------|-------------|-------------|
  | `@alaarab/ogrid-core` (hooks) | `@alaarab/ogrid-react` | React hooks, headless components, shared test factories |
  | `@alaarab/ogrid` | `@alaarab/ogrid-react-radix` | Radix UI implementation |
  | `@alaarab/ogrid-fluent` | `@alaarab/ogrid-react-fluent` | Fluent UI implementation |
  | `@alaarab/ogrid-material` | `@alaarab/ogrid-react-material` | Material UI implementation |
  | *(new)* | `@alaarab/ogrid-core` | Pure TypeScript types, algorithms, utilities (zero deps) |
  | *(new)* | `@alaarab/ogrid-js` | Vanilla JS data grid (class-based, no framework) |

### Added

- **`@alaarab/ogrid-core`**  -  New pure TypeScript package with zero dependencies. Contains all shared types (`IColumnDef`, `IFilters`, `FilterValue`, etc.), algorithms (sorting, filtering, pagination), and utilities (`exportToCsv`, `buildHeaderRows`, `computeAggregations`, etc.). 237 tests.

- **`@alaarab/ogrid-js`**  -  New vanilla JS data grid package. Class-based architecture with `EventEmitter`, `GridState`, and `TableRenderer`. Full feature parity with React: pagination, status bar, column chooser, cell selection, keyboard navigation, clipboard, undo/redo, inline editing, context menu, column resize, fill handle, marching ants overlay, row selection, column pinning, server-side data via `IDataSource`, sidebar (columns + filters panels), header filter popovers (text, multiSelect, date), CSV export, and table layout with ResizeObserver. 194 tests.

### Improved

- **React package deduplication**  -  `@alaarab/ogrid-react` now imports shared utilities and constants from `@alaarab/ogrid-core` instead of maintaining duplicate copies. Eliminates ~800 lines of duplicated source code and ~1,200 lines of duplicated tests. React's `IColumnDef<T>` now extends Core's `IColumnDef<T>` (no duplicate type definitions). `dataGridTypes.ts` reduced from ~207 to ~42 lines. `gridRowComparator.ts` is now a 3-line re-export from Core.

- **Lint cleanup**  -  Removed all unused imports, variables, and type parameters across all 6 packages. Added `eslint-disable` comments with explanations for intentional `exhaustive-deps` suppressions (stable refs excluded from dependency arrays).

- **Fluent build fix**  -  Added type declaration shim for `@fluentui/react-icons` (upstream package ships broken typings in v2.0.318).

### Changed

- **954 tests** across 6 packages (Core: 237, JS: 194, React: 247, Radix: 92, Fluent: 92, Material: 92). React test count decreased from 484 to 247 because duplicate utility tests were removed (those tests now run only in Core). JS test count increased from 68 to 194 with full feature parity.

---

## [1.9.0] – 2026-02-10

### BREAKING CHANGES

- **Grouped `useOGrid` returns**  -  The hook's flat return object is now organized into 4 logical groups: `pagination`, `columnChooser`, `layout`, `filters`. The `dataGridProps` field is unchanged.
  ```typescript
  // Before (1.8.x)
  const { page, setPage, pageSize, ... } = useOGrid(props, ref);
  // After (1.9.0)
  const { dataGridProps, pagination, columnChooser, layout, filters } = useOGrid(props, ref);
  pagination.page;  pagination.setPage(2);
  columnChooser.columns;  columnChooser.onVisibilityChange('col', true);
  ```
  Renamed: `columnChooserColumns`  to  `columnChooser.columns`, `handleVisibilityChange`  to  `columnChooser.onVisibilityChange`, `columnChooserPlacement`  to  `columnChooser.placement`.

- **`useKeyboardNavigation` params restructured**  -  Flat params object replaced with 4 groups: `data`, `state`, `handlers`, `features`. Internal change  -  only affects direct hook consumers (not OGrid/DataGridTable users).

- **`useUndoRedo` param renamed**  -  `maxHistory`  to  `maxUndoDepth` (default raised from 50 to 100). Result now also exposes `maxUndoDepth`.

### Added

- **New `IOGridApi` methods**  -  5 new methods on the grid API ref:
  - `clearFilters()`  -  Remove all active filters.
  - `clearSort()`  -  Reset to default sort field/direction.
  - `resetGridState(options?)`  -  Clear filters, sort, and selection in one call. Pass `{ keepSelection: true }` to preserve row selection.
  - `getDisplayedRows()`  -  Returns the currently visible (post-filter/sort/paginate) rows.
  - `refreshData()`  -  Re-trigger server-side data fetch (no-op for client-side).

- **Filter sub-hooks**  -  `useColumnHeaderFilterState` decomposed into 4 composable sub-hooks, each independently exported:
  - `useTextFilterState`  -  Text filter temp value and apply/clear.
  - `useMultiSelectFilterState`  -  Multi-select checkboxes, search, select/clear all.
  - `usePeopleFilterState`  -  People search with debounce, suggestions, select/clear.
  - `useDateFilterState`  -  Date range from/to temp values, apply/clear.

- **`useLatestRef` utility hook**  -  Generic hook that keeps a ref synced to the latest value. Eliminates boilerplate 2-line `useRef` + assignment pattern across all UI packages.

- **`UseOGridPagination`, `UseOGridColumnChooser`, `UseOGridLayout`, `UseOGridFilters`**  -  New exported sub-interfaces for the grouped `useOGrid` return type.

- **234 new tests** (total: **755** across all packages at v1.9.0  -  Core: 479, Radix: 92, Fluent: 92, Material: 92). New test suites:
  - `useTextFilterState.test.ts`, `useMultiSelectFilterState.test.ts`, `usePeopleFilterState.test.ts`, `useDateFilterState.test.ts`
  - `useColumnChooserState.test.ts`, `useColumnResize.test.ts`, `useInlineCellEditorState.test.ts`
  - `clientSideData.test.ts`, `paginationHelpers.test.ts`, `ogridHelpers.test.ts`, `dataGridStatusBar.test.ts`, `gridContextMenuHelpers.test.ts`

- **`pageSizeOptions` prop** on `IOGridProps`  -  Customizable page size dropdown options (default `[10, 25, 50, 100]`). Active page size is auto-inserted if missing.

### Improved

- **`dataGridProps` memoized**  -  `useOGrid` now wraps `dataGridProps` in `useMemo`, preventing unnecessary re-renders of `DataGridTable` when only pagination or column chooser state changes.

- **`useDataGridState` sub-objects memoized**  -  Each of the 6 return groups (`layout`, `rowSelection`, `editing`, `interaction`, `contextMenu`, `viewModels`) is individually `useMemo`-ized, so consumers only re-render when their specific slice changes.

- **Stable `handleGridKeyDown`**  -  `useKeyboardNavigation` now reads params from a ref instead of closing over 20+ values. The returned handler is a single stable callback (no dependency array churn).

- **Client-side filtering: single-pass predicate pipeline**  -  `processClientSideData` builds a predicate array and runs one `.filter()` pass instead of N sequential `.filter()` calls (one per column). Reduces allocations for grids with many filtered columns.

- **`buildHeaderRows` leaf count caching**  -  Uses a `Map` cache to avoid O(n^2) repeated subtree traversals for deeply nested column groups.

- **`useFilterOptions` stable deps**  -  `fields` array sorted+joined into a `useMemo` string key instead of inline `.slice().sort().join()` in the dependency array.

- **Stable empty-object references**  -  `EMPTY_LOADING_OPTIONS` constant avoids creating `{}` on every render for `loadingFilterOptions`.

- **`useLatestRef` across all UI packages**  -  Replaced 7+ manual `useRef`+assignment pairs per DataGridTable with `useLatestRef(value)` one-liners. Reduces boilerplate and ensures consistency.

- **Inline style hoisting**  -  All three InlineCellEditor components hoist rich-select styles (wrapper, dropdown, option, highlight, no-matches) to module-scope constants. Eliminates per-render object allocation.

- **Material DataGridTable sx hoisting**  -  Loading overlay, empty state, table wrapper, and inner loading box sx objects moved to module-scope constants.

- **Fluent row className optimization**  -  Replaced `.filter(Boolean).join(' ')` with template literal concatenation for row class computation.

- **Material fill handle / selection CSS vars**  -  Hardcoded colors (`#217346`, `#fff`) replaced with CSS custom properties (`--ogrid-selection`, `--ogrid-bg`, `--ogrid-bg-range`) for theme consistency.

- **MarchingAntsOverlay deduplication**  -  Keyframe injection checks for existing `<style id="ogrid-marching-ants-keyframes">` element instead of module-scope boolean, preventing issues with multiple OGrid instances or HMR.

- **`useOGrid` return sub-objects memoized**  -  `pagination`, `columnChooser`, `layout`, and `filters` return groups are each individually `useMemo`-ized. Previously they were plain objects recreated every render, defeating the grouping benefit.

- **`useClipboard` stable callbacks**  -  `handleCopy`, `handleCut`, and `handlePaste` now use `useLatestRef` for volatile dependencies (`items`, `visibleCols`, `selectionRange`, `activeCell`, `editable`, `onCellValueChanged`). Callbacks no longer recreate when data or selection changes  -  only `colOffset`, `beginBatch`, and `endBatch` remain as true deps.

- **`GridContextMenu` useMemo fix**  -  The handler memoization was using `[props]` as the dependency, which always changes (object identity). Now destructures individual handler props as deps, so handlers are only recomputed when actual callbacks change.

- **`SideBar` inline style hoisting**  -  ~20 inline style objects (tab strip, buttons, panels, filters, checkboxes) hoisted to module-scope constants. Eliminates per-render object allocation for every sidebar render.

- **`OGridLayout` rootStyle hoisted**  -  Root container style moved from inline to module scope.

- **Stable context menu props (all 3 UI packages)**  -  `onUndo`/`onRedo` fallbacks use module-scope `NOOP` instead of inline `() => {}`. `onPaste` wrapper uses `useCallback` (`handlePasteVoid`) instead of inline arrow function.

- **`commitCellEdit` stable callback**  -  `useDataGridState`'s `commitCellEdit` now reads `visibleCols` and `items.length` via `useLatestRef` instead of closing over them. The callback no longer recreates when columns or data change, which keeps the `editingState` memo group stable.

- **Client-side multiSelect filter: Set lookup**  -  `processClientSideData` multiSelect filter now uses `Set.has()` (O(1)) instead of `Array.includes()` (O(n)) per row. Significant for grids with many filter options.

- **`MarchingAntsOverlay` animation style hoisted**  -  Static marching ants CSS animation object moved to module scope.

- **`useColumnResize` cleanup on unmount**  -  Drag event listeners are now properly removed if the component unmounts mid-resize.

- **`mergeFilter` people filter cleanup**  -  Empty people filter values are now correctly removed from the filter object.

- **`ensurePageSizeInOptions`**  -  Pagination helper auto-inserts the active page size into the options list if it's not already present, preventing a missing option when `defaultPageSize` doesn't match standard options.

### Fixed

- **Fluent filter popover positioning**  -  Replaced manual `position: fixed` popover with Fluent UI's native `Popover`/`PopoverSurface` component. The filter dropdown was rendering far from the header when the grid was inside a scrollable container (e.g. SPFx web parts). Removed `Tooltip` wrapper around column name (was causing layout issues).

- **Page scroll on cell click**  -  Replaced `scrollIntoView()` with manual wrapper-only scroll math that only scrolls the grid container, not ancestor containers or the page. All `focus()` calls use `{ preventScroll: true }`.

- **Fluent hardcoded link colors**  -  Replaced `#0f6cbd`/`#115ea3`/`#0c3b5e` with Fluent design tokens (`--colorBrandForeground1`, etc.) for proper dark mode support.

- **Fill handle border color**  -  Radix and Fluent fill handle border changed from hardcoded `#fff` to `var(--ogrid-bg, #fff)`.

### Changed

- **Package READMEs**  -  All 4 package READMEs updated with feature highlights, AG Grid comparison table, and links to full documentation.

- **Docs improvements**  -  All feature doc pages (column-chooser, column-groups, column-pinning, editing, filtering, pagination, sorting) updated with richer examples showing numeric types, value formatters, rich select editors, and `defaultPageSize`/`pageSizeOptions`. Homepage hero grid now showcases rich select editors, date editing, and sidebar panel.

- **Fluent mock updated**  -  Added `Popover` and `PopoverSurface` mocks for the new filter popover implementation.

---

## [1.8.x] – 2026-02-10

### 1.8.2
- **DataGrid row rendering optimization**  -  Memoized row components to reduce unnecessary re-renders during cell selection and drag operations.

### 1.8.1
- Version bump with minor fixes.

### 1.8.0
- **Drag-selecting state**  -  `isDragging` flag in `DataGridCellInteractionState`.
- **`isRowInRange` utility**  -  Row-level selection range check for render optimization.
- **Mobile touch support**  -  Touch events for cell drag-selection and fill handle.
- **Memoized row rendering**  -  All three UI packages use memoized row components.

---

## [1.7.2] – 2026-02-10

### Improved

- **DataGridTable performance**  -  Added memoization across all three UI packages for row rendering and cell interaction.
- **Story consistency**  -  OGrid stories updated with consistent title wrapping.

### Changed

- **Material peer deps**  -  Updated to require MUI v7 (`@mui/material ^7.0.0`).

---

## [1.7.0] – 2026-02-09

### Added

- **`toolbarBelow` prop**  -  New slot on `OGrid` and `OGridLayout` for a secondary toolbar row below the primary toolbar (e.g. filter chips, breadcrumbs).

### Changed

- **Removed deprecated exports**  -  `FluentDataTable` and `IFluentDataTableProps` removed from Fluent package exports. Use `OGrid` instead.
- **Story refactor**  -  DataGridTable stories across all three UI packages updated to use unified `filters` prop and `onFilterChange`.
- **Simplified Material/Fluent internals**  -  `MaterialDataTable` and `FluentDataTable` components streamlined to remove deprecated types.

---

## [1.6.0] – 2026-02-09

### BREAKING CHANGES

- **FilterValue discriminated union**  -  `IFilters` values are now typed discriminated unions instead of raw values. All filter values must specify their `type`:
  ```typescript
  // Before (1.5.x)
  { status: ['Active', 'Closed'], name: 'Alice' }
  // After (1.6.0)
  { status: { type: 'multiSelect', value: ['Active', 'Closed'] }, name: { type: 'text', value: 'Alice' } }
  ```
  Supported types: `{ type: 'text', value: string }`, `{ type: 'multiSelect', value: string[] }`, `{ type: 'people', value: UserLike }`, `{ type: 'date', value: IDateFilterValue }`.

- **Unified filter API on DataGridTable**  -  `IOGridDataGridProps` now uses `filters: IFilters` + `onFilterChange: (key, value) => void` instead of the 8 split filter props (`multiSelectFilters`, `textFilters`, `peopleFilters`, `dateFilters` and their onChange handlers). This does NOT affect `OGrid` consumers  -  only direct `DataGridTable` users.

- **Grouped `useDataGridState` returns**  -  The hook's return object is now organized into 6 logical groups instead of 42 flat properties:
  - `layout`  -  column structure, sizing, container dimensions
  - `rowSelection`  -  selected rows, selection handlers
  - `editing`  -  cell editing state, commit/cancel
  - `interaction`  -  active cell, selection range, keyboard, clipboard, fill handle, undo/redo
  - `contextMenu`  -  menu position, handlers (note: `contextMenu` position renamed to `menuPosition`)
  - `viewModels`  -  headerFilterInput, cellDescriptorInput, statusBarConfig, showEmptyInGrid

- **Removed deprecated props**  -  `title`, `gap`, and `columnChooser` removed from `OGridLayout`. Consumers should render titles outside `<OGrid>` and use `toolbarEnd` for column chooser placement.

- **Removed `toDataGridFilterProps`**  -  This helper was replaced by the unified filter API; use `filters`/`onFilterChange` directly.

### Added

- **`processClientSideData` utility**  -  Pure function extracted from `useOGrid` for client-side filtering and sorting. Can be used independently for custom data processing pipelines.
- **Wildcard re-exports**  -  All three UI packages now use `export * from '@alaarab/ogrid-core'` instead of cherry-picked re-export lists. Every core type is automatically available from any UI package import.
- **Grouped state sub-interfaces**  -  `DataGridLayoutState`, `DataGridRowSelectionState`, `DataGridEditingState`, `DataGridCellInteractionState`, `DataGridContextMenuState`, `DataGridViewModelState` are exported for consumers building custom grid wrappers.

### Fixed

- **Material InlineCellEditor auto-focus**  -  Added `useEffect` auto-focus matching Radix/Fluent behavior.

### Improved

- **Phase 2: Descriptor-to-component pattern**  -  All three UI packages now use the full suite of 6 core helpers (`getCellRenderDescriptor`, `buildInlineEditorProps`, `buildPopoverEditorProps`, `getCellInteractionProps`, `resolveCellDisplayContent`, `resolveCellStyle`). Each package's `renderCellContent` is now a thin ~50-line mapping from descriptors to framework-specific JSX.

---

## [1.5.0] – 2026-02-09

### Added

- **Side Bar**  -  Toggle-able side panel with `sideBar` prop (`boolean | ISideBarDef`). Includes two panels:
  - **Columns Panel**  -  Show/hide column visibility with checkboxes, Select All / Clear All buttons
  - **Filters Panel**  -  Inline filter controls (text, multiSelect, date range, people) per filterable column
- **Column State Persistence API**  -  Save and restore complete grid state with `getColumnState()` and `applyColumnState(state)` on `IOGridApi`. State includes:
  - `columnOrder`, `columnWidths`, `filters`, `pinnedColumns`, `visibleColumns`, `sort`
  - New callbacks: `onColumnResized(columnId, width)`, `onColumnPinned(columnId, pinned)`
  - `initialColumnWidths` and `pinnedColumns` props on `IOGridDataGridProps` for declarative initialization
- **Multi-Row Grouped Column Headers**  -  `buildHeaderRows()` utility handles arbitrary nesting depth. `IColumnGroupDef` with `headerName` and `children`. All three UI packages render multi-row `<thead>` with `.groupHeaderCell` styling.
- **Built-in Column Types**  -  Extended `IColumnMeta.type` to `'text' | 'numeric' | 'date' | 'boolean'`:
  - **Date type**: Auto-formats via `toLocaleDateString()`, date range filter (from/to), chronological sorting, native `<input type="date">` editor
  - **Boolean type**: Displays `True`/`False`, center-aligned, defaults to checkbox editor
- **Rich Select Editor**  -  New `cellEditor: 'richSelect'` with searchable dropdown. Headless `useRichSelectState` hook (search, filter, keyboard nav). All three UI packages implement the dropdown with inline search.
- **Status Bar Aggregation**  -  `computeAggregations()` utility calculates `sum`, `avg`, `min`, `max`, `count` for numeric selected cells. Rendered in StatusBar when selection range exists.
- **Ctrl+Arrow Excel-Style Navigation**  -  Ctrl+Up/Down/Left/Right jumps to data region edges (Excel behavior):
  - Non-empty + non-empty neighbor  to  scan to last non-empty before gap/edge
  - Empty or empty neighbor  to  skip empties to next non-empty or edge
  - Ctrl+Shift+Arrow extends selection to the same target
- **Unified Grid Layout**  -  `OGridLayout` wraps everything in a single bordered container:
  - **Toolbar strip**: `toolbar` (custom ReactNode, left) + `toolbarEnd` (column chooser, right)
  - **Footer strip**: Pagination controls inside bordered container
  - **Column chooser placement**: `columnChooser` prop (`boolean | 'toolbar' | 'sidebar'`) controls where column chooser renders
  - `title` prop deprecated (renders above container for backward compat)
- **Undo/Redo Context Menu**  -  Context menu items for Undo/Redo with keyboard shortcut labels (Ctrl+Z/Y, ⌘ on Mac). `canUndo`/`canRedo` boolean props on `IOGridProps` and `IOGridDataGridProps`.
- **521 tests** across all packages (Core: 245, Radix: 92, Fluent: 92, Material: 92).

### Changed

- **Cell Selection Colors**  -  Selection colors changed from blue (#0066cc) to Excel green (#217346) via `--ogrid-selection` CSS variable
- **Drag Selection Performance**  -  Eliminated 60-120Hz re-renders during drag selection. During drag, bypass React state entirely using refs + `requestAnimationFrame` + DOM attribute toggling (`data-drag-range`). React state only committed on mouseup (single re-render). Same optimization applied to fill handle.
- **Context Menu Behavior**  -  Context menu now only appears on cell right-click (not wrapper/headers/empty space). `useContextMenu.handleCellContextMenu` now calls `preventDefault()` on the event.
- **useOGrid Layout Mode**  -  Default `layoutMode` changed from `'content'` to `'fill'` for consistency with DataGridTable
- **Clipboard Copy**  -  `useClipboard.handleCopy` now uses `col.valueFormatter` before `String()` conversion, fixing `[object Object]` output for complex types like `UserLike`
- **DataGridTable Styling**  -  Removed outer `border` and `border-radius` from DataGridTable components (OGridLayout provides the container border)

### Fixed

- **Cell Click Target**  -  Padding moved from `<td>` to `.cellContent` div so entire cell is clickable
- **Batch Visibility Bug**  -  Select All / Clear All in side bar now use `onSetVisibleColumns(Set)` instead of per-column `onVisibilityChange` to avoid stale closure batching bugs

---

## [1.3.2] – 2026-02-09

### Fixed

- **Pinned column sticky positioning**  -  Radix: boosted SCSS specificity with `.dataTable` qualifier to override `position: relative` on `th`/`td`. Fluent/Material: applied sticky `left`/`right` positioning to both header and body cells for pinned columns.

### Improved

- **Drag selection performance**  -  Bypassed React state during mouse drag using refs + `requestAnimationFrame` + DOM `data-drag-range` attributes for visual feedback. React state committed only on mouseup (single re-render). Same pattern applied to `useFillHandle`.

---

## [1.3.1] – 2026-02-09

### Changed

- **Default layout mode**  -  `useOGrid` default `layoutMode` changed from `'content'` to `'fill'` for consistency with DataGridTable.
- **Batch processing**  -  Clipboard, fill handle, and undo/redo hooks now support batch operations (`beginBatch`/`endBatch`) for grouped edits.

### Improved

- **Cell selection**  -  Enhanced selection and clipboard handling, improved checkbox styling.

---

## [1.3.0] – 2026-02-09

### Added

- **Marching Ants Overlay**  -  `MarchingAntsOverlay` component for visual feedback on selection and copy/cut ranges (animated dashed border).
- **Value Parsers**  -  Utility functions for parsing various data types: `parseNumber`, `parseCurrency`, `parseDate`, `parseEmail`, `parseBoolean` with unit tests.
- **Context Menu Enhancements**  -  Undo/redo actions with keyboard shortcut labels displayed in context menu.

### Improved

- **Clipboard**  -  Enhanced copy/cut/paste with proper range tracking and marching ants visual feedback.
- **Keyboard navigation**  -  Additional keybindings and improved cell navigation.

---

## [1.2.2] – 2026-02-09

### Changed

- **`getRowId` type widened**  -  Return type changed from `string` to `string | number`.
- **`sortBy` made optional**  -  `sortBy` is now optional in `IOGridDataGridProps` (was required).

---

## [1.2.0] – 2026-02-08

### Added

- **Radix UI package** (`@alaarab/ogrid`)  -  Lightweight default implementation using Radix primitives and native HTML. Same feature set as Fluent and Material.
- **Spreadsheet features**  -  Cell range selection, copy/cut/paste (TSV), fill handle, context menu (Shift+F10), keyboard navigation, undo/redo, row selection, status bar.
- **Shared test factories**  -  `core/src/testing/` contains `createDataGridTableTests`, `createColumnHeaderFilterTests`, `createOGridTests`, `createSpreadsheetTests`, `createColumnChooserTests`, `createPaginationControlsTests`. UI package tests are 5-line wrappers calling these factories, ensuring feature parity.
- **266 tests** across all packages (Core: 86, Radix: 60, Fluent: 60, Material: 60).
- **Headless state hooks** in core  -  `useDataGridState`, `useColumnHeaderFilterState`, `useColumnChooserState`, `useInlineCellEditorState`. UI packages are thin view layers.
- **Core utilities**  -  `getPaginationViewModel`, `getHeaderFilterConfig`, `getCellRenderDescriptor`, `getStatusBarParts`, `getContextMenuHandlers`.
- **Headless components**  -  `OGridLayout`, `StatusBar`, `GridContextMenu` in core.

### Fixed

- **Infinite re-render** in `useColumnHeaderFilterState`  -  Destructuring defaults (`selectedValues = []`, `options = []`) created new array references on every render, triggering infinite `useEffect` cycles when the popover was open.
- **Material popover not opening in tests**  -  `Popover open` was gated on `!!popoverPosition` (set via `setTimeout(0)`), preventing the popover from rendering synchronously. Aligned with Radix/Fluent pattern.

### Changed

- **Test architecture**  -  Eliminated ~3,000 lines of duplicated test code across UI packages. All UI tests now delegate to shared factories in core.
- **Core build**  -  `tsconfig.json` excludes `**/testing/**` from production build (testing files use jest globals).

---

## [1.1.0] – 2026-02-07

### Added

- **Cell editing (P0)**  -  Inline editing with `onCellValueChanged`; built-in editors: `text`, `select` (with `cellEditorParams.values`), `checkbox`. Column-level `editable` and `cellEditor` on `IColumnDef`; optional `cellEditorParams`. Fluent: inline `Input`/`Select`/`Checkbox`; Material: `editable` + `processRowUpdate` with `singleSelect`/`valueOptions`.
- **Custom popup editors (P0)**  -  `cellEditorPopup` on column def; custom React component as `cellEditor` rendered in Popover (Fluent) or Popover (Material). `ICellEditorProps` with `value`, `onValueChange`, `onCommit`, `onCancel`, `item`, `column`, `cellEditorParams`.
- **Value getters / formatters (P0)**  -  `valueGetter` and `valueFormatter` on `IColumnDef`; core `getCellValue()`; used for filtering, sorting, and display when no `renderCell`.
- **Cell styles (P0)**  -  `cellStyle` on `IColumnDef` (static or `(item) => CSSProperties`); applied in both Fluent and Material DataGridTable cell rendering.
- **Column groups (P0)**  -  `IColumnGroupDef` with `headerName` and `children`; core `flattenColumns()`; `columns` prop accepts flat or tree. Fluent: single header row from flattened columns; Material: `columnGroupingModel` for multi-row group headers.
- **Dynamic columns (P0)**  -  Column change handling: Fluent clears sizing overrides for removed columns; DynamicColumns story (Fluent + Material) toggles column set.
- **Grid API (P0)**  -  `IOGridApi<T>` with `setRowData`, `setLoading`, `getColumnState`, `setFilterModel`. OGrid (Fluent + Material) uses `forwardRef` + `useImperativeHandle`; optional `isLoading` prop; internal data/loading state when using API without controlled props.

### Changed

- **OGrid**  -  Now a `forwardRef` component; pass a ref to access `IOGridApi`. When neither `data` nor `dataSource` is provided, grid uses internal data (empty by default); `setRowData` updates it.

---

## [1.0.0] – 2026-02-07

### Added

- **Monorepo restructure** -- Project rebranded from `@alaarab/fluent-data-table` to **OGrid** with three packages:
  - `@alaarab/ogrid-core` -- Framework-agnostic types (`IColumnDef`, `IDataSource`, `IFilters`, `UserLike`), hooks (`useFilterOptions`), and utilities (`exportToCsv`, `toDataGridFilterProps`, `toUserLike`).
  - `@alaarab/ogrid-fluent` -- Fluent UI implementation (FluentDataTable, DataGridTable, ColumnHeaderFilter, ColumnChooser, PaginationControls).
  - `@alaarab/ogrid-material` -- Material UI implementation using `@mui/x-data-grid` (MaterialDataTable, DataGridTable, ColumnHeaderFilter, ColumnChooser, PaginationControls).
- **React 17 + 18 support** -- Peer dependencies allow `react ^17.0.0 || ^18.0.0`.
- **Storybook** -- Per-package Storybook instances (Fluent on port 6006, Material on port 6007).
- **Example apps** -- Vite-powered example apps for both Fluent and Material in `packages/examples/`.
- **74 tests** across all packages (20 core, 33 fluent, 21 material).

### Migration from `@alaarab/fluent-data-table`

Replace imports:

```diff
- import { FluentDataTable, type IColumnDef, ... } from '@alaarab/fluent-data-table';
+ import { FluentDataTable, type IColumnDef, ... } from '@alaarab/ogrid-fluent';
```

All types, hooks, and utilities are re-exported from `@alaarab/ogrid-fluent` for backward compatibility. No API changes -- just the package name.

---

## Pre-OGrid History (`@alaarab/fluent-data-table`)

### [1.2.2] – 2025-02-05

- Version bump.

### [1.2.1] – 2025-02-05

- `useFilterOptions` accepts `IDataSource<T>` directly (no adapter needed).
- `FluentDataTable` passes `dataSource` directly to `useFilterOptions`.
- Removed `IDataGridDataSource`, `IDataGridQueryParams`, `toLegacyFilters`.
- Added `DataGridTable` `isLoading` and `loadingMessage` overlay.

### [1.2.0]

- Single `IDataSource<T>` and unified `IFilters`; client-side (`data`) and server-side (`dataSource`).
- `IFetchParams`, `IPageResult`, `toDataGridFilterProps`, `toUserLike`.
- Optional controlled mode: `page`, `sort`, `filters`, `visibleColumns` and `on*` callbacks.
