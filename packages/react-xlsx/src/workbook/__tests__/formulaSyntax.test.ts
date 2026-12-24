/** What is a formula, and what only starts with "=". */
import { describe, expect, test } from 'bun:test';
import { isFormula } from '../formulaSyntax';

const FORMULAS = [
  '1', '-1.5e3%', 'A1', '$A$1:B$2', 'SUM(A1:A3)', 'sum (A1,,2)', 'NOW()', 'IF(A1<>"a ""b"" c",,-1)', '(1+2)*3^-2', '"x"&A1&"y"', 'A1=B1', 'A1>=2',
  "'My Sheet'!A1+'Bob''s'!B2:C3", 'Sheet1!$A:$B', 'SUM(1:3,$2:$4,A:A)', 'SUM(Jan:Dec!A1)', '[1]Prices!A1', "'[Book 1.xlsx]Sheet 1'!A1", '[1]!Rate*2', '[1]!Rate(A1)', 'Sheet1!#REF!+#N/A', 'Sheet1!Sales[Amount]', 'Sheet1!1:3', 'A1:C3 (B2:D4)',
  'Sales[Amount]', 'SUM(Sales[[#Headers],[Net]:[Gross]])', '[@Price]*2', "SUBTOTAL(109,[Column'[])", 'SUM({1,-2;3,"a"})', 'A1:C3 B2:D4', 'SUM((A1:A2,C1:C2))', 'A1#', '@A1:A3',
  'LET(x,1,x+1)', 'LAMBDA(x,x+1)(5)', '_xlfn.XLOOKUP(A1,B:B,C:C)', 'LOG10(5)', 'Größe*2', 'TRUE', '  A1 + 1 ', 'A1:INDEX(B:B,3)', '--A1', '.5+1.',
  // Cells two names share. Excel takes words it doesn't know for names too.
  'SUM(Sales Jan)', 'A1:A3 Jan', 'Sales A1:A3', 'SUM(Rate#)', 'A1:C3 INDEX(B:B,3)', 'see the note below',
];
const TEXTS = [
  '', ' ', '=', '==== Totals ====', '> see below', '=)', ')', '1+', '*2', '1+1 apples', 'see the note!', 'A1,B1', 'SUM(A1', 'SUM(A1))', 'SUM(1+)', '(1,2', '()', '"open', "cmd|' /C calc'!A0",
  '{1,2', '{1,2)', 'SUM(A1;B1)', '1.2.3', '1A', 'A1 1', 'A1!!', '50 %off', '#', '!A1', 'A1 "x"', '1 A1', `"${'x'.repeat(256)}"`, `${'1+'.repeat(5000)}1`,
];

describe('isFormula', () => {
  test.each(FORMULAS)('%s is one', (text) => expect(isFormula(text)).toBe(true));
  test('text is not', () => {
    expect(TEXTS.filter(isFormula)).toEqual([]);
  });
  test('takes no longer for text made to be slow', () => {
    const start = performance.now();
    for (const piece of ["'", '[', "['", '(', 'a!', 'A1:', '"', 'a.', '[[', '$', '1:']) isFormula(piece.repeat(Math.floor(8192 / piece.length)));
    expect(performance.now() - start).toBeLessThan(500);
  });
});
