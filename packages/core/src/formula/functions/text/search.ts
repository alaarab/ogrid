import { define, type Args } from '../../arguments';
import { MAX_TEXT_LENGTH } from '../../limits';
import { FormulaError, type IFormulaFunction } from '../../types';
import { wildcard } from '../../wildcard';

/** FIND and SEARCH(find, within, [start=1]). `indexOf` looks from the start of the text it gets. */
function finder(indexOf: (within: string, find: string, args: Args) => number): IFormulaFunction {
  return define(2, 3, (args) => {
    const find = args.text(0), within = args.text(1), start = args.whole(2, 1);
    const index = start < 1 || start > within.length + 1 ? -1 : indexOf(within.slice(start - 1), find, args);
    return index < 0 ? new FormulaError('#VALUE!', 'Text not found') : index + start;
  });
}

/**
 * Substring search and replacement: SUBSTITUTE, FIND, SEARCH, REPLACE.
 */
export function registerTextSearchFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('FIND', finder((within, find) => within.indexOf(find)));
  registry.set('SEARCH', finder((within, find, { context }) => wildcard(find)(within, true, context.consumeWork)));

  // SUBSTITUTE(text, old, new, [which]): all of them, or only the nth.
  registry.set('SUBSTITUTE', define(3, 4, (args) => {
    const text = args.text(0), old = args.text(1), replacement = args.text(2);
    const which = args.count > 3 ? args.whole(3) : undefined;
    if (which !== undefined && which < 1) return new FormulaError('#VALUE!', 'SUBSTITUTE instance_num must be >= 1');
    if (old === '') return text;
    const parts = text.split(old);
    if (which !== undefined) return parts.length <= which ? text : parts.slice(0, which).join(old) + replacement + parts.slice(which).join(old);
    if (text.length + (parts.length - 1) * (replacement.length - old.length) > MAX_TEXT_LENGTH) return new FormulaError('#VALUE!', 'SUBSTITUTE result too long');
    return parts.join(replacement);
  }));

  registry.set('REPLACE', define(4, 4, (args) => {
    const text = args.text(0), start = args.whole(1) - 1, count = args.whole(2);
    if (start < 0 || count < 0) return new FormulaError('#VALUE!', 'Invalid REPLACE position');
    return text.slice(0, start) + args.text(3) + text.slice(start + count);
  }));
}
