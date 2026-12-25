/**
 * The functions of Excel that few sheets use, such as NORM.DIST, PRICE, HEX2DEC
 * and TAKE. They are a separate entry, so that only grids that need them
 * download them: pass `excelFunctions` as the custom functions of the engine.
 */
import { arrays } from './excelFunctions/arrays';
import { bonds } from './excelFunctions/bonds';
import { complexNumbers } from './excelFunctions/complex';
import { database } from './excelFunctions/database';
import { distributions } from './excelFunctions/distributions';
import { engineering } from './excelFunctions/engineering';
import { financial } from './excelFunctions/financial';
import { information, lookup } from './excelFunctions/information';
import { math } from './excelFunctions/math';
import { regression } from './excelFunctions/regression';
import { inCategory } from './excelFunctions/shared';
import { statistics } from './excelFunctions/statistics';
import { text } from './excelFunctions/text';
import type { IFormulaFunction } from './types';

export const excelFunctions: Record<string, IFormulaFunction> = {
  ...inCategory('Math', math),
  ...inCategory('Statistical', { ...statistics, ...distributions, ...regression }),
  ...inCategory('Financial', { ...financial, ...bonds }),
  ...inCategory('Engineering', { ...engineering, ...complexNumbers }),
  ...inCategory('Database', database),
  ...inCategory('Lookup', { ...arrays, ...lookup }),
  ...inCategory('Text', text),
  ...inCategory('Information', information),
};
