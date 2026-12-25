/** Formulas as people know them, and as files have them. */
import { describe, expect, test } from 'bun:test';
import { normalizeFormula, toFileFormula, withTableName } from '../formulaReferences';
import { mapReferences } from '../workbook/references';

describe('a formula of the grid and in a file', () => {
  test.each([
    ['=SUM(A1:A3)', 'SUM(A1:A3)'],
    ['=XLOOKUP(A1,B:B,C:C)&" FILTER(x) "', '_xlfn.XLOOKUP(A1,B:B,C:C)&" FILTER(x) "'],
    ["=SORT (FILTER('IFS(1)'!A1:A3,B1:B3))", "_xlfn._xlws.SORT (_xlfn._xlws.FILTER('IFS(1)'!A1:A3,B1:B3))"],
    // The first cell of a formula that spilled.
    ["=SUM(A1#,Data!$B$2#,'It''s'!C3#)", "SUM(_xlfn.ANCHORARRAY(A1),_xlfn.ANCHORARRAY(Data!$B$2),_xlfn.ANCHORARRAY('It''s'!C3))"],
    ['=A1+#REF!', 'A1+#REF!'],
    // One cell of a range.
    ['=@A:A&"@"', '_xlfn.SINGLE(A:A)&"@"'],
    ['=@Data!A1:A9%', '_xlfn.SINGLE(Data!A1:A9)%'],
    ['=@(A1:A9%)', '_xlfn.SINGLE((A1:A9%))'],
    ['=@INDEX(A:A,3):B9^2', '_xlfn.SINGLE(INDEX(A:A,3):B9)^2'],
    ['=SUM(@A1:A3,@FILTER(@B:B,C:C))', 'SUM(_xlfn.SINGLE(A1:A3),_xlfn.SINGLE(_xlfn._xlws.FILTER(_xlfn.SINGLE(B:B),C:C)))'],
    // The row of a table that the formula is in.
    ['=[@Net]*Sales[@Net]', '[[#This Row],[Net]]*Sales[[#This Row],[Net]]'],
    ['=SUM(Sales[@[Net]:[Unit price]])', 'SUM(Sales[[#This Row],[Net]:[Unit price]])'],
    ["=Sales[@[Joe's '[x']]]", "Sales[[#This Row],[Joe's '[x']]]".replace("Joe's", "Joe''s")].map((text) => text.replace("[Joe's", "[Joe''s")) as [string, string],
    ['=ROWS(Sales[@])', 'ROWS(Sales[#This Row])'],
    ['=SUM(Sales[[#Totals],[Net]],Sales[Net])', 'SUM(Sales[[#Totals],[Net]],Sales[Net])'],
    // Names that a formula gives to values.
    ['=LET(x,A1,y,x+1,x*y+Data!x)', '_xlfn.LET(_xlpm.x,A1,_xlpm.y,_xlpm.x+1,_xlpm.x*_xlpm.y+Data!x)'],
    ['=LET(net, SUM(A1:A3,1), net&"net")+net', '_xlfn.LET(_xlpm.net, SUM(A1:A3,1), _xlpm.net&"net")+net'],
    ['=MAP(A1:A3,LAMBDA(a,[b],a+LET(c,b,c)))', '_xlfn.MAP(A1:A3,_xlfn.LAMBDA(_xlpm.a,_xlop.b,_xlpm.a+_xlfn.LET(_xlpm.c,_xlpm.b,_xlpm.c)))'],
    ['=LET(f,LAMBDA(x,x*2),f(3))', '_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2),_xlpm.f(3))'],
  ])('%s', (grid, file) => {
    expect(toFileFormula(grid)).toBe(file);
    expect(normalizeFormula(file)).toBe(grid);
  });

  test('of a file that says it in another way', () => {
    expect(['_XLFN.XLOOKUP(1,A1,B1)', '=SUM(1)', 'SINGLE(-A1:A3%)', '_xlfn.ANCHORARRAY(INDEX(A1,1))', 'Sales[[#This Row], [Net]]', 'LET(x,1,x)', '"open'].map(normalizeFormula))
      .toEqual(['=XLOOKUP(1,A1,B1)', '=SUM(1)', '=@(-A1:A3%)', '=ANCHORARRAY(INDEX(A1,1))', '=Sales[@Net]', '=LET(x,1,x)', '="open']);
  });

  test('has the name of the table in front of its columns', () => {
    expect(['=[@Net]*[Net]', '=Other[Net]+[[#Totals],[Net]]', '=[1]Sheet1!A1+"[Net]"', "='[Net]x'!A1"].map((formula) => withTableName(formula, 'Sales')))
      .toEqual(['=Sales[@Net]*Sales[Net]', '=Other[Net]+Sales[[#Totals],[Net]]', '=[1]Sheet1!A1+"[Net]"', "='[Net]x'!A1"]);
  });
});

test('cells are only found where a formula has cells', () => {
  const found = (formula: string) => { const cells: string[] = []; mapReferences(formula, (reference) => { cells.push(`${reference.sheet ?? ''}${reference.start.col ?? ''}:${reference.start.row ?? ''}`); return reference; }); return cells; };
  expect(["'Q1 A1'!Rate", 'LOG10(5)', 'RATE2024+1E5', 'my.A1+x_A1', 'A1B2', '"A1"&Sales[A1]', '[1]Data!A1', 'été1+ÄA1'].flatMap(found)).toEqual([]);
  expect(found("'Q1 A1'!B2+C3*D:D-Data!$E$5")).toHaveLength(4);
});
