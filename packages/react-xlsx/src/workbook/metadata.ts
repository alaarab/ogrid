// The workbook's metadata part. Its one use here is to tell formulas that
// spill by themselves (Excel 365) from array formulas typed with
// Ctrl+Shift+Enter; what else is in it is kept.

import { MAIN_NS } from './styles';
import { child, descendants, element, isElement, isOn, kids, localName, parseXml, xmlOf, XML_HEADER, type XmlElement } from './xml';

const DYNAMIC_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray';
/** Order of the lists in the part. */
const LISTS = ['metadataTypes', 'metadataStrings', 'mdxMetadata', 'futureMetadata', 'cellMetadata', 'valueMetadata', 'extLst'];

/** The metadata with a record for spilling formulas, and that record's number. */
export function withDynamicRecord(xml: string | undefined): { xml: string; record: string } {
  const root = xml ? parseXml(xml) : element('metadata', { xmlns: MAIN_NS });
  root.attrs = { ...root.attrs, 'xmlns:xda': DYNAMIC_NS };
  const list = (name: string, matches: (node: XmlElement) => boolean = () => true, attrs: Record<string, string> = {}): XmlElement => {
    const known = kids(root, name).find(matches);
    if (known) return known;
    const made = element(name, { ...attrs, count: '0' });
    const place = root.children.findIndex((node) => isElement(node) && LISTS.indexOf(localName(node)) > LISTS.indexOf(name));
    root.children.splice(place < 0 ? root.children.length : place, 0, made);
    return made;
  };
  const entry = (owner: XmlElement, name: string, matches: (node: XmlElement) => boolean, make: () => XmlElement): number => {
    const items = kids(owner, name);
    const known = items.findIndex(matches);
    if (known >= 0) return known;
    owner.children.push(make());
    owner.attrs.count = String(items.length + 1);
    return items.length;
  };
  const type = entry(list('metadataTypes'), 'metadataType', (node) => node.attrs.name === 'XLDAPR', () => element('metadataType', {
    name: 'XLDAPR', minSupportedVersion: '120000', copy: '1', pasteAll: '1', pasteValues: '1', merge: '1', splitFirst: '1', rowColShift: '1',
    clearFormats: '1', clearComments: '1', assign: '1', coerce: '1', cellMeta: '1',
  }));
  const isSpill = (node: XmlElement) => descendants(node, 'dynamicArrayProperties').some((item) => isOn(item.attrs.fDynamic));
  const block = entry(list('futureMetadata', (node) => node.attrs.name === 'XLDAPR', { name: 'XLDAPR' }), 'bk', isSpill, () => element('bk', {}, [
    element('extLst', {}, [element('ext', { uri: '{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}' }, [element('xda:dynamicArrayProperties', { fDynamic: '1', fCollapsed: '0' })])]),
  ]));
  // Types count from one, blocks from zero.
  const record = entry(list('cellMetadata'), 'bk', (node) => Number(child(node, 'rc')?.attrs.t) === type + 1 && Number(child(node, 'rc')?.attrs.v) === block,
    () => element('bk', {}, [element('rc', { t: String(type + 1), v: String(block) })]));
  return { xml: XML_HEADER + xmlOf(root), record: String(record + 1) };
}
