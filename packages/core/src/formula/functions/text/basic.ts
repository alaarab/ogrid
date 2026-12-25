import { define, type Args } from '../../arguments';
import { toText } from '../../evaluator';
import { FormulaError, type IFormulaFunction } from '../../types';
import { MAX_TEXT_LENGTH } from '../../limits';

const onText = (change: (text: string) => unknown) => define(1, 1, (args) => change(args.text(0)));

/** Letter by letter, so that ß stays as it is and a text as long as it was. */
function toCapitals(text: string): string {
  const all = text.toUpperCase();
  if (all.length === text.length) return all;
  return Array.from(text, (letter) => {
    const capital = letter.toUpperCase();
    return capital.length === letter.length ? capital : letter;
  }).join('');
}

function joined(args: Args): string {
  let text = '';
  args.each(0, args.count, (value) => {
    if (value instanceof FormulaError) throw value;
    text += toText(value);
  });
  return text;
}

/** A number of characters; 1 when there is no argument. */
function characters(args: Args, index: number): number {
  const count = args.count > index ? args.whole(index) : 1;
  if (count < 0) throw new FormulaError('#VALUE!', 'A number of characters is 0 or more');
  return count;
}

/**
 * Core string manipulation: concatenation, casing, trimming, slicing, length,
 * repetition, comparison, and cleanup (CONCATENATE, UPPER, LEFT, MID, REPT, ...).
 */
export function registerBasicTextFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('CONCATENATE', define(1, -1, joined));
  registry.set('CONCAT', define(1, -1, joined));
  registry.set('UPPER', onText(toCapitals));
  registry.set('LOWER', onText((text) => text.toLowerCase()));
  registry.set('PROPER', onText((text) => text.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_match, before: string, letter: string) => before + toCapitals(letter))));
  registry.set('LEN', onText((text) => text.length));
  // Runs of spaces become one, but tabs and line breaks stay.
  registry.set('TRIM', onText((text) => text.replace(/ +/g, ' ').replace(/^ | $/g, '')));
  // eslint-disable-next-line no-control-regex
  registry.set('CLEAN', onText((text) => text.replace(/[\x00-\x1F]/g, '')));
  registry.set('EXACT', define(2, 2, (args) => args.text(0) === args.text(1)));

  registry.set('LEFT', define(1, 2, (args) => args.text(0).slice(0, characters(args, 1))));
  registry.set('RIGHT', define(1, 2, (args) => {
    const text = args.text(0);
    return text.slice(Math.max(0, text.length - characters(args, 1)));
  }));
  registry.set('MID', define(3, 3, (args) => {
    const text = args.text(0), start = args.whole(1) - 1, count = characters(args, 2);
    return start < 0 ? new FormulaError('#VALUE!', 'MID starts at 1') : text.slice(start, start + count);
  }));
  registry.set('REPT', define(2, 2, (args) => {
    const text = args.text(0), times = characters(args, 1);
    // Also stops =REPT("x",1e10) exhausting memory.
    return text.length * times > MAX_TEXT_LENGTH ? new FormulaError('#VALUE!', 'REPT result too long') : times ? text.repeat(times) : '';
  }));
}
