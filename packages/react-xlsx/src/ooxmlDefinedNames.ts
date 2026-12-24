// Loaded on XLSX read/write only.
import type ExcelJS from 'exceljs';
import type JSZip from 'jszip';
import { setSourceDefinedNames, sourceDefinedNamesOf } from './definedNames';
import { children, descendants, element, localName, parseXml, textOf, xmlOf, type XmlElement } from './xmlParts';

const WORKBOOK = 'xl/workbook.xml';
/** Another workbook's cell: `[1]Sheet1!A1`, unlike the table column `Sales[2024]`. */
const EXTERNAL_REFERENCE = /(?<![\w.\]])\[\d+\]/;
/** Elements that come after `definedNames` in a workbook part. */
const AFTER_NAMES = new Set(['calcPr', 'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst']);

const sheetNames = (book: XmlElement): string[] => descendants(book, 'sheet').map((node) => node.attrs.name ?? '');

export async function readDefinedNames(workbook: ExcelJS.Workbook, zip: JSZip): Promise<void> {
  const file = zip.file(WORKBOOK);
  if (!file) return;
  const book = parseXml(await file.async('string'));
  const sheets = sheetNames(book);
  setSourceDefinedNames(workbook, descendants(book, 'definedName').flatMap((node) => {
    // A name that calls a macro has nothing to call in the saved file.
    if (!node.attrs.name || node.attrs.vbProcedure === '1' || node.attrs.xlm === '1') return [];
    const { localSheetId, ...rest } = node.attrs;
    const scope = localSheetId === undefined ? undefined : sheets[Number(localSheetId)];
    if (localSheetId !== undefined && scope === undefined) return [];
    const attrs = Object.fromEntries(Object.entries(rest).filter(([name]) => !name.includes(':')));
    return [{ attrs, scope, text: textOf(node) }];
  }));
}

/** Put the file's own names back in place of what ExcelJS wrote for them. */
export async function writeDefinedNames(workbook: ExcelJS.Workbook, zip: JSZip): Promise<void> {
  const file = zip.file(WORKBOOK);
  const source = sourceDefinedNamesOf(workbook);
  if (!file || !source.length) return;
  const book = parseXml(await file.async('string'));
  const sheets = sheetNames(book);
  const hasLinks = children(book, 'externalReferences').length > 0;
  const kept = source.filter((entry) => hasLinks || !EXTERNAL_REFERENCE.test(entry.text));

  // ExcelJS writes ordinary names without their scope, so one of its entries
  // can stand for several of ours; print names always carry their sheet.
  const key = (name: string, scope: string | undefined) => name === '_xlnm.Print_Area' || name === '_xlnm.Print_Titles' ? `${name} ${scope}` : name;
  const replaced = new Set(source.map((entry) => key(entry.attrs.name ?? '', entry.scope)));
  const added = descendants(book, 'definedName').filter((node) =>
    !replaced.has(key(node.attrs.name ?? '', node.attrs.localSheetId === undefined ? undefined : sheets[Number(node.attrs.localSheetId)])));
  const nodes = kept.map(({ attrs, scope, text }) => {
    const node = element('definedName', { ...attrs, ...(scope === undefined ? {} : { localSheetId: String(sheets.indexOf(scope)) }) });
    node.children = [text];
    return node;
  });

  book.children = book.children.filter((child) => typeof child === 'string' || localName(child) !== 'definedNames');
  const all = [...nodes, ...added];
  if (all.length) {
    const next = book.children.findIndex((child) => typeof child !== 'string' && AFTER_NAMES.has(localName(child)));
    book.children.splice(next < 0 ? book.children.length : next, 0, element('definedNames', {}, all));
  }
  zip.file(WORKBOOK, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xmlOf(book)}`);
}
