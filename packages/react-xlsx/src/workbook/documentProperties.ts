// Author, title and the like, in the two small parts Excel keeps them in.

import type { SourcePackage } from './package';
import type { Workbook } from './workbook';
import { element, escapeText, isElement, kids, localName, parseXml, textOf, xmlOf, XML_HEADER, type XmlElement } from './xml';

const CORE_NS = {
  'xmlns:cp': 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties', 'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
  'xmlns:dcterms': 'http://purl.org/dc/terms/', 'xmlns:dcmitype': 'http://purl.org/dc/dcmitype/', 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
};
const APP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';

const TEXTS = [
  ['dc:title', 'title'], ['dc:subject', 'subject'], ['dc:creator', 'creator'], ['cp:keywords', 'keywords'], ['dc:description', 'description'],
  ['cp:lastModifiedBy', 'lastModifiedBy'], ['cp:category', 'category'], ['cp:contentStatus', 'contentStatus'], ['dc:language', 'language'],
] as const;
const DATES = [['dcterms:created', 'created'], ['dcterms:modified', 'modified'], ['cp:lastPrinted', 'lastPrinted']] as const;
const APP = [['Manager', 'manager'], ['Company', 'company']] as const;

/** The properties as text, to see whether any changed. */
export function propertyPrints(workbook: Workbook): { core: string; app: string } {
  return {
    core: JSON.stringify([...TEXTS.map(([, key]) => workbook[key]), workbook.revision, ...DATES.map(([, key]) => workbook[key])]),
    // This part also lists the sheets.
    app: JSON.stringify([...APP.map(([, key]) => workbook[key]), workbook.worksheets.map((sheet) => sheet.name)]),
  };
}

export function readCoreProperties(workbook: Workbook, pkg: SourcePackage): { core: string; app: string } {
  const read = (kind: string) => {
    const xml = pkg.text(pkg.targets('', kind)[0] ?? '');
    return new Map(kids(xml ? parseXml(xml) : undefined).map((node) => [localName(node), textOf(node)]));
  };
  const core = read('core-properties');
  const app = read('extended-properties');
  const nameOf = (tag: string) => tag.slice(tag.indexOf(':') + 1);
  for (const [tag, key] of TEXTS) if (core.get(nameOf(tag))) workbook[key] = core.get(nameOf(tag));
  for (const [tag, key] of APP) if (app.get(tag)) workbook[key] = app.get(tag);
  for (const [tag, key] of DATES) {
    const date = new Date(core.get(nameOf(tag)) ?? '');
    if (!Number.isNaN(date.getTime())) workbook[key] = date;
  }
  const revision = Number(core.get('revision'));
  if (revision) workbook.revision = revision;
  return propertyPrints(workbook);
}

/** The file's element with some children replaced; undefined takes one out. */
function change(node: XmlElement, values: ReadonlyArray<readonly [tag: string, xml: string | undefined]>): string {
  const names = new Set(values.map(([tag]) => tag.slice(tag.indexOf(':') + 1)));
  const kept = node.children.filter((item) => isElement(item) && !names.has(localName(item)));
  return XML_HEADER + xmlOf({ ...node, children: [...kept, ...values.flatMap(([, xml]) => xml === undefined ? [] : [{ raw: xml }])] });
}
const isoSeconds = (date: Date) => date.toISOString().replace(/\.\d+Z$/, 'Z');

export function corePropertiesXml(workbook: Workbook, source: string | undefined): string {
  const node = source ? parseXml(source) : element('cp:coreProperties');
  return change({ ...node, attrs: { ...node.attrs, ...CORE_NS } }, [
    ...TEXTS.map(([tag, key]) => [tag, workbook[key] ? `<${tag}>${escapeText(workbook[key])}</${tag}>` : undefined] as const),
    ['cp:revision', workbook.revision === undefined ? undefined : `<cp:revision>${workbook.revision}</cp:revision>`],
    ...DATES.map(([tag, key]) => {
      const date = workbook[key];
      if (!date) return [tag, undefined] as const;
      return [tag, tag.startsWith('cp:') ? `<${tag}>${isoSeconds(date)}</${tag}>` : `<${tag} xsi:type="dcterms:W3CDTF">${isoSeconds(date)}</${tag}>`] as const;
    }),
  ]);
}

export function appPropertiesXml(workbook: Workbook, source: string | undefined): string {
  const node = source ? parseXml(source) : element('Properties', { xmlns: APP_NS }, [element('Application', {}, ['Microsoft Excel'])]);
  return change(node, [
    // Excel lists sheet and range names here for others to read, and makes the list again when it saves.
    ['HeadingPairs', undefined], ['TitlesOfParts', undefined],
    ...APP.map(([tag, key]) => [tag, workbook[key] ? `<${tag}>${escapeText(workbook[key])}</${tag}>` : undefined] as const),
  ]);
}
