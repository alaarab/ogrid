import { excelFunctions } from '../../excel-functions';
import { FormulaEngine } from '../../formulaEngine';
import { getFunctionMetadata } from '../../functionMetadata';
import { createBuiltInFunctions } from '../../functions';
import { calculate } from './cases';

const names = Object.keys(excelFunctions);
const builtIns = createBuiltInFunctions();

describe('excelFunctions', () => {
  it('has no function that the engine has already', () => {
    expect(names.filter((name) => builtIns.has(name) || name !== name.toUpperCase())).toEqual([]);
  });

  it.each(names)('%s has a description, a category and a signature that fits', (name) => {
    const made = excelFunctions[name];
    const shown = getFunctionMetadata(name, excelFunctions);
    if (!made || !shown) throw new Error('missing');
    expect(shown.category).not.toBe('Custom');
    expect(shown.description).toMatch(/^.{8,130}\.$/);
    expect(shown.args.filter((arg) => !arg.optional).length).toBe(made.minArgs);
    expect(shown.repeatStart === undefined ? shown.args.length : -1).toBe(made.maxArgs);
  });

  it('works in an engine, next to the functions that are built in', () => {
    const engine = new FormulaEngine({ customFunctions: excelFunctions });
    const cells = { getCellValue: () => 3, getRowCount: () => 5, getColumnCount: () => 5 };
    engine.setFormula(1, 0, '=ROUND(NORM.DIST(A1,3,1,TRUE),2)+TRUE()', cells);
    expect(engine.getValue(1, 0)).toBe(1.5);
  });
});

describe('TRUE, FALSE and NA', () => {
  it.each([['TRUE()', true], ['FALSE()', false], ['IF(FALSE(),1,2)', 2], ['NA()', '#N/A'], ['ISNA(NA())', true], ['IFNA(NA(),5)', 5]])('%s', (formula, expected) => {
    expect(calculate(formula)).toBe(expected);
  });
  it('are built in', () => {
    expect(['TRUE', 'FALSE', 'NA'].map((name) => getFunctionMetadata(name)?.category)).toEqual(['Logical', 'Logical', 'Information']);
  });
});
