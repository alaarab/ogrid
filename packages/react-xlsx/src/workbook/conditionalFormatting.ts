// Conditional formats. Excel stores them twice over: the 2007 rules, and an
// extension block for what came later (data bar details, hand-picked icons,
// rules that look at other sheets). Both read into one list.

import { colorXml, readColor, readDifferential, type StyleTable } from './styles';
import type { ColorValue, ConditionalFormatting, ConditionalFormattingRule, ConditionalValue } from './types';
import { child, descendants, escapeText, flag, kids, localName, number, parseXml, tag, textOf, type XmlElement } from './xml';

export const X14_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';
export const XM_NS = 'http://schemas.microsoft.com/office/excel/2006/main';
export const FORMATS_EXT = '{78C0D931-6437-407d-A8EE-F0AAD7539E65}';
const RULE_ID_EXT = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';

const TEXT_TYPES = new Set(['containsText', 'containsBlanks', 'notContainsBlanks', 'containsErrors', 'notContainsErrors']);
const SIMPLE_ICON_SETS = /^(?!3Triangles|3Stars|5Boxes|NoIcons)/;

const clean = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
const numeric = (text: string): number | string => text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : text;

function readValue(node: XmlElement): ConditionalValue {
  const inner = child(node, 'f');
  const text = inner ? textOf(inner) : node.attrs.val;
  return clean({
    type: node.attrs.type as ConditionalValue['type'],
    value: text === undefined || text === '' ? undefined : node.attrs.type === 'formula' ? text : numeric(text),
    gte: node.attrs.gte === undefined ? undefined : flag(node.attrs.gte),
  });
}

function readRule(node: XmlElement, styles: StyleTable): ConditionalFormattingRule {
  const { attrs } = node;
  const text = TEXT_TYPES.has(attrs.type ?? '');
  const dxf = child(node, 'dxf');
  const style = dxf ? readDifferential(dxf) : attrs.dxfId === undefined ? undefined : styles.differential(Number(attrs.dxfId));
  // The extension writes formulas as xm:f, and repeats the range after them.
  const formulae = kids(node).filter((item) => ['formula', 'f'].includes(localName(item))).map((item) => numeric(textOf(item)));
  const scale = child(node, 'colorScale');
  const bar = child(node, 'dataBar');
  const icons = child(node, 'iconSet');
  const values = scale ?? bar ?? icons;
  const picked = kids(icons, 'cfIcon');
  return clean({
    type: (text ? 'containsText' : attrs.type ?? 'expression') as ConditionalFormattingRule['type'],
    operator: text ? attrs.type : attrs.operator,
    priority: number(attrs.priority),
    stopIfTrue: flag(attrs.stopIfTrue),
    text: attrs.text,
    timePeriod: attrs.timePeriod,
    rank: number(attrs.rank),
    percent: flag(attrs.percent),
    bottom: flag(attrs.bottom),
    aboveAverage: flag(attrs.aboveAverage),
    equalAverage: flag(attrs.equalAverage),
    stdDev: number(attrs.stdDev),
    formulae: formulae.length ? formulae : undefined,
    style,
    cfvo: values && kids(values, 'cfvo').map(readValue),
    ...(scale ? { color: kids(scale, 'color').map((color) => readColor(color) ?? {}) } : {}),
    ...(bar ? { color: readColor(child(bar, 'color')), ...barDetails(bar) } : {}),
    ...(icons ? {
      iconSet: icons.attrs.iconSet ?? '3TrafficLights1', reverse: flag(icons.attrs.reverse), showValue: flag(icons.attrs.showValue), custom: flag(icons.attrs.custom),
      icons: picked.length ? picked.map((icon) => ({ iconSet: icon.attrs.iconSet ?? 'NoIcons', iconId: number(icon.attrs.iconId) ?? 0 })) : undefined,
    } : {}),
  });
}

const barDetails = (bar: XmlElement): Partial<ConditionalFormattingRule> => clean({
  minLength: number(bar.attrs.minLength), maxLength: number(bar.attrs.maxLength), showValue: flag(bar.attrs.showValue),
  border: flag(bar.attrs.border), gradient: flag(bar.attrs.gradient),
  negativeBarColorSameAsPositive: flag(bar.attrs.negativeBarColorSameAsPositive),
  negativeBarBorderColorSameAsPositive: flag(bar.attrs.negativeBarBorderColorSameAsPositive),
  axisPosition: bar.attrs.axisPosition as ConditionalFormattingRule['axisPosition'],
  direction: bar.attrs.direction as ConditionalFormattingRule['direction'],
  borderColor: readColor(child(bar, 'borderColor')), negativeFillColor: readColor(child(bar, 'negativeFillColor')),
  negativeBorderColor: readColor(child(bar, 'negativeBorderColor')), axisColor: readColor(child(bar, 'axisColor')),
});

/** @param blocks Source of each `conditionalFormatting` element. @param extension Source of the extension block. */
export function readConditionalFormats(blocks: string[], extension: string | undefined, styles: StyleTable): ConditionalFormatting[] {
  const byId = new Map<string, ConditionalFormattingRule>();
  const out = blocks.map((xml): ConditionalFormatting => {
    const node = parseXml(xml);
    const rules = kids(node, 'cfRule').map((item) => {
      const rule = readRule(item, styles);
      const id = textOf(descendants(child(item, 'extLst'), 'id')[0]);
      if (id) byId.set(id, rule);
      return rule;
    });
    return { ref: node.attrs.sqref ?? '', rules, ...(flag(node.attrs.pivot) ? { pivot: true } : {}) };
  });
  if (!extension) return out;
  for (const node of descendants(parseXml(extension), 'conditionalFormatting')) {
    const ref = textOf(child(node, 'sqref')).trim();
    const own: ConditionalFormattingRule[] = [];
    for (const item of kids(node, 'cfRule')) {
      const known = byId.get(item.attrs.id ?? '');
      const rule = readRule(item, styles);
      if (!known) own.push({ ...rule, extended: true });
      else {
        // The newer block knows more about the same data bar, except its main color.
        const { type: _type, color: _color, priority: _priority, ...details } = rule;
        Object.assign(known, details);
      }
    }
    if (own.length && ref) out.push({ ref, rules: own, ...(flag(node.attrs.pivot) ? { pivot: true } : {}) });
  }
  return out;
}

const topLeft = (ref: string) => (ref.split(/[\s:]/)[0] as string).replace(/\$/g, '');
const quoted = (text: string) => text.replace(/"/g, '""');

/** The formula Excel wants next to a text or date rule, for rules that didn't bring one. */
function impliedFormula(rule: ConditionalFormattingRule, ref: string): string | undefined {
  const at = topLeft(ref);
  const text = quoted(rule.text ?? '');
  if (rule.type === 'containsText') {
    switch (rule.operator) {
      case 'containsBlanks': return `LEN(TRIM(${at}))=0`;
      case 'notContainsBlanks': return `LEN(TRIM(${at}))>0`;
      case 'containsErrors': return `ISERROR(${at})`;
      case 'notContainsErrors': return `NOT(ISERROR(${at}))`;
      default: return `NOT(ISERROR(SEARCH("${text}",${at})))`;
    }
  }
  if (rule.type === 'notContainsText') return `ISERROR(SEARCH("${text}",${at}))`;
  if (rule.type === 'beginsWith') return `LEFT(${at},LEN("${text}"))="${text}"`;
  if (rule.type === 'endsWith') return `RIGHT(${at},LEN("${text}"))="${text}"`;
  if (rule.type !== 'timePeriod') return undefined;
  const month = (offset: number) => `AND(MONTH(${at})=MONTH(EDATE(TODAY(),${offset})),YEAR(${at})=YEAR(EDATE(TODAY(),${offset})))`;
  switch (rule.timePeriod) {
    case 'yesterday': return `FLOOR(${at},1)=TODAY()-1`;
    case 'today': return `FLOOR(${at},1)=TODAY()`;
    case 'tomorrow': return `FLOOR(${at},1)=TODAY()+1`;
    case 'last7Days': return `AND(TODAY()-FLOOR(${at},1)<=6,FLOOR(${at},1)<=TODAY())`;
    case 'lastWeek': return `AND(TODAY()-ROUNDDOWN(${at},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN(${at},0)<(WEEKDAY(TODAY())+7))`;
    case 'thisWeek': return `AND(TODAY()-ROUNDDOWN(${at},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN(${at},0)-TODAY()<=7-WEEKDAY(TODAY()))`;
    case 'nextWeek': return `AND(ROUNDDOWN(${at},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN(${at},0)-TODAY()<(15-WEEKDAY(TODAY())))`;
    case 'lastMonth': return month(-1);
    case 'thisMonth': return month(0);
    case 'nextMonth': return month(1);
    default: return undefined;
  }
}

const isOwnBlock = (rule: ConditionalFormattingRule): boolean =>
  rule.extended === true || (rule.type === 'iconSet' && (rule.custom === true || !!rule.icons || !SIMPLE_ICON_SETS.test(rule.iconSet ?? '3TrafficLights1')));
const hasBarDetails = (rule: ConditionalFormattingRule): boolean => rule.type === 'dataBar' && (
  [rule.border, rule.gradient, rule.axisPosition, rule.direction, rule.borderColor, rule.negativeFillColor, rule.negativeBorderColor, rule.axisColor].some((v) => v !== undefined)
  || !!rule.cfvo?.some(({ type }) => type === 'autoMin' || type === 'autoMax'));

/** Rule numbers can't collide with Excel's own, which are random. */
const ruleId = (n: number) => `{0061A11D-6701-4000-8000-${n.toString(16).toUpperCase().padStart(12, '0')}}`;

export function writeConditionalFormats(formats: ConditionalFormatting[], styles: StyleTable): { main: string; extension: string } {
  let next = Math.max(0, ...formats.flatMap(({ rules }) => rules.map((rule) => rule.priority ?? 0)));
  let ids = 0;
  let extension = '';
  const main = formats.map(({ ref, rules, pivot }) => {
    let inner = '';
    let newer = '';
    for (const rule of rules) {
      const priority = rule.priority ?? ++next;
      if (isOwnBlock(rule)) { newer += extensionRule(rule, ref, priority, styles, ruleId(++ids)); continue; }
      const details = hasBarDetails(rule) ? ruleId(++ids) : undefined;
      if (details) newer += tag('x14:cfRule', { type: 'dataBar', id: details }, barXml(rule, 'x14:'));
      inner += mainRule(rule, ref, priority, styles, details);
    }
    if (newer) extension += tag('x14:conditionalFormatting', { 'xmlns:xm': XM_NS, pivot: pivot || undefined }, `${newer}<xm:sqref>${escapeText(ref)}</xm:sqref>`);
    return inner ? tag('conditionalFormatting', { sqref: ref, pivot: pivot || undefined }, inner) : '';
  }).join('');
  return { main, extension: extension && tag('x14:conditionalFormattings', {}, extension) };
}

function ruleAttributes(rule: ConditionalFormattingRule, priority: number) {
  const text = rule.type === 'containsText';
  return {
    type: text ? rule.operator ?? 'containsText' : rule.type,
    priority, stopIfTrue: rule.stopIfTrue || undefined,
    aboveAverage: rule.aboveAverage === false ? false : undefined, equalAverage: rule.equalAverage || undefined, stdDev: rule.stdDev,
    percent: rule.percent || undefined, bottom: rule.bottom || undefined, rank: rule.type === 'top10' ? rule.rank ?? 10 : undefined,
    operator: text ? (rule.operator === undefined || rule.operator === 'containsText' ? 'containsText' : undefined) : rule.operator,
    text: rule.text, timePeriod: rule.timePeriod,
  };
}

const formulasOf = (rule: ConditionalFormattingRule, ref: string): Array<string | number> => {
  if (rule.formulae?.length) return rule.formulae;
  const implied = impliedFormula(rule, ref);
  return implied === undefined ? [] : [implied];
};

function mainRule(rule: ConditionalFormattingRule, ref: string, priority: number, styles: StyleTable, details: string | undefined): string {
  const inner = formulasOf(rule, ref).map((formula) => `<formula>${escapeText(String(formula))}</formula>`).join('')
    + (rule.type === 'colorScale' ? tag('colorScale', {}, valuesXml(rule, '') + colorsOf(rule).map((color) => colorXml('color', color)).join('')) : '')
    + (rule.type === 'dataBar' ? barXml(rule, '') : '')
    + (rule.type === 'iconSet' ? tag('iconSet', iconAttributes(rule), valuesXml(rule, '')) : '')
    + (details ? `<extLst>${tag('ext', { 'xmlns:x14': X14_NS, uri: RULE_ID_EXT }, `<x14:id>${details}</x14:id>`)}</extLst>` : '');
  return tag('cfRule', { ...ruleAttributes(rule, priority), dxfId: rule.style ? styles.addDifferential(rule.style) : undefined }, inner);
}

function extensionRule(rule: ConditionalFormattingRule, ref: string, priority: number, styles: StyleTable, id: string): string {
  const inner = formulasOf(rule, ref).map((formula) => `<xm:f>${escapeText(String(formula))}</xm:f>`).join('')
    + (rule.type === 'dataBar' ? barXml(rule, 'x14:') : '')
    + (rule.type === 'colorScale' ? tag('x14:colorScale', {}, valuesXml(rule, 'x14:') + colorsOf(rule).map((color) => colorXml('x14:color', color)).join('')) : '')
    + (rule.type === 'iconSet' ? tag('x14:iconSet', { ...iconAttributes(rule), custom: rule.custom || !!rule.icons || undefined },
      valuesXml(rule, 'x14:') + (rule.icons ?? []).map((icon) => tag('x14:cfIcon', { ...icon })).join('')) : '')
    + (rule.style ? styles.differentialXml(rule.style, 'x14:dxf') : '');
  return tag('x14:cfRule', { ...ruleAttributes(rule, priority), id }, inner);
}

const colorsOf = ({ color }: ConditionalFormattingRule): ColorValue[] => Array.isArray(color) ? color : color ? [color] : [];
const iconAttributes = (rule: ConditionalFormattingRule) => ({
  iconSet: rule.iconSet ?? '3TrafficLights1', showValue: rule.showValue === false ? false : undefined, reverse: rule.reverse || undefined,
});

function valuesXml({ cfvo = [] }: ConditionalFormattingRule, prefix: '' | 'x14:'): string {
  return cfvo.map(({ type, value, gte }) => {
    const plain = prefix ? type : type === 'autoMin' ? 'min' : type === 'autoMax' ? 'max' : type;
    const strict = gte === false ? false : undefined;
    return prefix ? tag('x14:cfvo', { type, gte: strict }, value === undefined ? '' : `<xm:f>${escapeText(String(value))}</xm:f>`) : tag('cfvo', { type: plain, val: value, gte: strict });
  }).join('');
}

function barXml(rule: ConditionalFormattingRule, prefix: '' | 'x14:'): string {
  const lengths = { minLength: rule.minLength, maxLength: rule.maxLength, showValue: rule.showValue === false ? false : undefined };
  if (!prefix) return tag('dataBar', lengths, valuesXml(rule, '') + colorXml('color', colorsOf(rule)[0] ?? { argb: 'FF638EC6' }));
  return tag('x14:dataBar', {
    minLength: rule.minLength ?? 0, maxLength: rule.maxLength ?? 100, showValue: lengths.showValue, border: rule.border || undefined, gradient: rule.gradient === false ? false : undefined,
    direction: rule.direction, negativeBarColorSameAsPositive: rule.negativeBarColorSameAsPositive || undefined,
    negativeBarBorderColorSameAsPositive: rule.negativeBarBorderColorSameAsPositive === false ? false : undefined,
    axisPosition: rule.axisPosition === 'auto' ? 'automatic' : rule.axisPosition,
  }, valuesXml(rule, 'x14:') + (rule.extended ? colorXml('x14:fillColor', colorsOf(rule)[0]) : '') + colorXml('x14:borderColor', rule.borderColor)
    + colorXml('x14:negativeFillColor', rule.negativeFillColor) + colorXml('x14:negativeBorderColor', rule.negativeBorderColor) + colorXml('x14:axisColor', rule.axisColor));
}
