import { areasOf, isReference } from '../references';
import { FormulaError, type FormulaErrorType } from '../types';
import { check, fn, type Functions } from './shared';

const ERROR_NUMBERS: Partial<Record<FormulaErrorType, number>> = {
  '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#SPILL!': 9, '#CALC!': 14,
};

export const information: Functions = {
  'ERROR.TYPE': fn('error_val', 'Number for the kind of an error, or #N/A when it is none.', (args) => {
    const value = args.raw(0);
    return (value instanceof FormulaError ? ERROR_NUMBERS[value.type] : undefined) ?? new FormulaError('#N/A', 'Not an error');
  }, true),
};

export const lookup: Functions = {
  AREAS: fn('reference', 'Number of ranges in a reference such as (A1:A3,C1).', (args) => {
    const areas = areasOf(args.node(0));
    check(areas.every(isReference), '#VALUE!');
    return areas.length;
  }),
  HYPERLINK: fn('link_location, [friendly_name]', 'Text of a link: friendly_name, or else where it goes.', (args) => args.value(args.given(1) ? 1 : 0), true),
};
