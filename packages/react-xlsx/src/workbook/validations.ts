// Reading and writing data validation. Rules that look at another sheet can
// sit in Excel 2010's extension block instead of the main list.

import { dateToSerial, serialToDate } from '@alaarab/ogrid-core/number-format';
import { parseRanges } from './address';
import { XM_NS } from './conditionalFormatting';
import type { DataValidations } from './sheetContent';
import type { DataValidation, DataValidationOperator, DataValidationType } from './types';
import { child, descendants, escapeText, flag, kids, localName, parseXml, tag, textOf, type XmlElement } from './xml';

export const VALIDATIONS_EXT = '{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}';
const FLAGS = ['allowBlank', 'showDropDown', 'showInputMessage', 'showErrorMessage'] as const;
const WORDS = ['errorStyle', 'imeMode', 'errorTitle', 'error', 'promptTitle', 'prompt'] as const;

export function readValidations(xml: string, validations: DataValidations, date1904: boolean, extended = false): void {
  for (const node of descendants(parseXml(xml), 'dataValidation')) {
    const sqref = node.attrs.sqref ?? textOf(child(node, 'sqref')).trim();
    validations.load(parseRanges(sqref), readRule(node, date1904), extended);
  }
}

function readRule(node: XmlElement, date1904: boolean): DataValidation {
  const { attrs } = node;
  const type = (attrs.type && attrs.type !== 'none' ? attrs.type : 'any') as DataValidationType;
  const bounds = kids(node).filter((item) => /^formula[12]$/.test(localName(item))).map((item) => {
    const text = textOf(item).trim();
    if (type === 'list' || type === 'custom' || text === '' || !Number.isFinite(Number(text))) return text;
    return type === 'date' ? serialToDate(Number(text), date1904) : Number(text);
  });
  const compares = type !== 'any' && type !== 'list' && type !== 'custom';
  return Object.fromEntries(Object.entries({
    type,
    operator: compares ? (attrs.operator ?? 'between') as DataValidationOperator : undefined,
    formulae: bounds.length ? bounds : undefined,
    ...Object.fromEntries(FLAGS.map((key) => [key, flag(attrs[key])])),
    ...Object.fromEntries(WORDS.map((key) => [key, attrs[key]])),
  }).filter(([, value]) => value !== undefined)) as unknown as DataValidation;
}

export function writeValidations(validations: DataValidations, date1904: boolean): { main: string; extension: string } {
  const lists = { main: [] as string[], extension: [] as string[] };
  for (const { sqref, rule, extended } of validations) {
    const attrs = {
      type: rule.type === 'any' ? undefined : rule.type,
      operator: rule.operator === 'between' ? undefined : rule.operator,
      ...Object.fromEntries(FLAGS.map((key) => [key, rule[key] || undefined])),
      ...Object.fromEntries(WORDS.map((key) => [key, rule[key]])),
    };
    const bounds = (rule.formulae ?? []).map((bound) => escapeText(String(bound instanceof Date ? dateToSerial(bound, date1904) : bound).replace(/^=/, '')));
    if (extended) {
      lists.extension.push(tag('x14:dataValidation', attrs, bounds.map((bound, i) => `<x14:formula${i + 1}><xm:f>${bound}</xm:f></x14:formula${i + 1}>`).join('') + `<xm:sqref>${sqref}</xm:sqref>`));
    } else lists.main.push(tag('dataValidation', { ...attrs, sqref }, bounds.map((bound, i) => `<formula${i + 1}>${bound}</formula${i + 1}>`).join('')));
  }
  return {
    main: lists.main.length ? tag('dataValidations', { count: lists.main.length }, lists.main.join('')) : '',
    extension: lists.extension.length ? tag('x14:dataValidations', { 'xmlns:xm': XM_NS, count: lists.extension.length }, lists.extension.join('')) : '',
  };
}
