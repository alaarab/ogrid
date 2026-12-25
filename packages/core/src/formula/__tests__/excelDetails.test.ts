import { describe, expect, test } from 'bun:test';
import { FormulaEngine } from '../formulaEngine';
import { FormulaError } from '../types';

/** What a formula comes to, with TRUE in A1, A2:A4 empty and 24 in A5. */
function result(formula: string): unknown {
  const values: Record<string, unknown> = { '0:0': true, '4:0': 24 };
  const engine = new FormulaEngine();
  const accessor = { getCellValue: (col: number, row: number) => values[`${row}:${col}`] ?? null, getRowCount: () => 5, getColumnCount: () => 1 };
  engine.setFormula(5, 9, `=${formula}`, accessor);
  const value = engine.getValue(5, 9);
  return value instanceof FormulaError ? value.type : value;
}

describe('details of functions that Excel has its own way with', () => {
  test.each<[string, unknown]>([
    ['TEXTJOIN({",",";"},TRUE,"a","b","c","d")', 'a,b;c,d'],
    ['TEXTJOIN({"","-"},FALSE,"a","","c")', 'a-c'],
    ['TEXTJOIN(", ",TRUE,"a",A2:A4,"c")', 'a, c'],
    ['YEAR(TRUE)', 1900], ['MONTH(A1)', 1], ['DAY(TRUE)', 1], ['HOUR(TRUE)', 0], ['WEEKDAY(TRUE)', 1], ['DAYS(TRUE,0)', 1], ['DAYS360(TRUE,30)', 29], ['EDATE(TRUE,1)', '#VALUE!'],
    ['SECOND(59.6/86400)', 0], ['MINUTE(59.6/86400)', 1], ['HOUR(0.9999999)', 0], ['SECOND(59.4/86400)', 59],
    ['ROUND(1E300,10)', 1e300], ['ROUNDUP(-1E300,10)', -1e300], ['ROUND(1E20,300)', 1e20], ['ROUND(123,-400)', 0], ['ROUNDUP(123,-400)', '#NUM!'], ['ROUNDUP(0,-400)', 0],
    ['ROUND(2.5,0)', 3], ['ROUND(-1.005,2)', -1.01], ['TRUNC(1234.567,-2)', 1200], ['ROUND(1E-300,400)', 1e-300],
    ['1E-7&""', '0.0000001'], ['-1E-7&""', '-0.0000001'], ['LEN(1E-7)', 9], ['1/30000&""', '3.33333333333333E-05'], ['1E-21&""', '1E-21'], ['0.00001234&""', '0.00001234'],
    ['1.5E-19&""', '1.5E-19'], ['0.1&""', '0.1'], ['1E21&""', '1E+21'], ['0&""', '0'], ['1/3&""', '0.333333333333333'], ['1.5E300&""', '1.5E+300'],
    ['UPPER("straße é")', 'STRAßE É'], ['PROPER("ßa ab")', 'ßa Ab'],
    ['LARGE({1,2,3},1.5)', 2], ['LARGE({1,2,3},0.5)', '#NUM!'], ['SMALL({1,2,3},1.5)', 1], ['LARGE({1,2,3},4)', '#NUM!'],
    ['TYPE({1,2;3,4})', 64], ['TYPE(A1:A3)', 64], ['TYPE(A1)', 4], ['TYPE("a")', 2], ['TYPE(1/0)', 16], ['TYPE(A2)', 1],
    ['CEILING.MATH(5.5,2,"x")', '#VALUE!'], ['FLOOR.MATH(5.5,2)', 4],
    ['RATE(12,0,0,-1000)', '#NUM!'], ['NPER(0.1,100,-1000)', '#NUM!'], ['NPER(0.1,0,0)', '#NUM!'],
    ['GCD(TRUE,2)', '#VALUE!'], ['LCM(TRUE,2)', '#VALUE!'], ['QUOTIENT(TRUE,1)', '#VALUE!'], ['MROUND(TRUE,1)', '#VALUE!'], ['RANDBETWEEN(TRUE,1)', '#VALUE!'],
    ['LCM(6,A2:A5)', 24], ['GCD(18,A2:A5)', 6], ['LCM(5,0)', 0],
  ])('%s', (formula, expected) => {
    expect(result(formula)).toEqual(expected);
  });
});
