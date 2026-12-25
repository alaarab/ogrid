import { FormulaEngine } from '../formulaEngine';
import { FormulaError, type IGridDataAccessor } from '../types';

const NA = new FormulaError('#N/A');
const day = (text: string) => new Date(`${text}T00:00:00Z`);

function sheet(data: unknown[][]) {
  const accessor: IGridDataAccessor = { getCellValue: (col, row) => data[row]?.[col], getRowCount: () => data.length, getColumnCount: () => 12 };
  const engine = new FormulaEngine();
  const show = (value: unknown) => value instanceof FormulaError ? value.type : value ?? null;
  /** The value, or all values of an array. */
  const calc = (formula: string): unknown => {
    const col = 8, row = data.length + 5;
    engine.setFormula(col, row, formula, accessor);
    const spill = engine.getSpillRange?.(col, row);
    if (!spill || (spill.endRow === row && spill.endCol === col)) return show(engine.getValue(col, row));
    return Array.from({ length: spill.endRow - row + 1 }, (_, r) => Array.from({ length: spill.endCol - col + 1 }, (_, c) => show(engine.getValue(col + c, row + r))));
  };
  return { calc, engine, accessor, data };
}

/** x 10 y / y 20 x / x 30 */
const letters = () => sheet([['x', 10, 'y'], ['y', 20, 'x'], ['x', 30, null]]);

function check(cases: ReadonlyArray<readonly [string, unknown]>, make = letters) {
  for (const [formula, expected] of cases) {
    const result = make().calc(formula);
    try {
      if (typeof expected === 'number' && typeof result === 'number') expect(result).toBeCloseTo(expected, 9);
      else expect(result).toEqual(expected as never);
    } catch (error) {
      throw new Error(`${formula}: ${(error as Error).message}`);
    }
  }
}

describe('arrays where a function takes one value', () => {
  it('give one result for each value', () => check([
    ['=SUMPRODUCT(1/COUNTIF(A1:A3,A1:A3))', 2],
    ['=SUM(SUMIF(A1:A3,C1:C2,B1:B3))', 60],
    ['=COUNTIF(A1:A3,C1:C2)', [[1], [2]]],
    ['=SUM(COUNTIFS(A1:A3,{"x","y"},B1:B3,">10"))', 2],
    ['=INDEX(B1:B3,{3,1})', [[30, 10]]],
    ['=XLOOKUP(C1:C2,A1:A3,B1:B3)', [[20], [10]]],
    ['=VLOOKUP(C1:C2,A1:B3,2,FALSE)', [[20], [10]]],
    ['=VLOOKUP("y",A1:C3,{2,3},FALSE)', [[20, 'x']]],
    ['=FILTER(B1:B3,ISNUMBER(MATCH(A1:A3,C1:C1,0)))', 20],
    ['=SWITCH(A1:A3,"x",1,2)', [[1], [2], [1]]],
    ['=IFS(B1:B3>15,"big",TRUE,"small")', [['small'], ['big'], ['big']]],
    ['=VLOOKUP(20,CHOOSE({1,2},B1:B3,A1:A3),2,FALSE)', 'y'],
    ['=SUM(LARGE(B1:B3,{1,2}))', 50],
    ['=SUM(1*ISODD(B1:B3/10))', 2],
    ['=SUM(ROW(A1:A3))', 6],
    ['=SUMPRODUCT((A1:A3="x")*ROW(A1:A3))', 4],
    ['=SUMPRODUCT(MOD(ROW(A1:A3),2)*B1:B3)', 40],
    ['=COLUMN(A1:C1)', [[1, 2, 3]]],
    ['=SUM((A:A="x")*ROW(A:A))', 4],
  ]));

  it('are computed arrays too', () => check([
    ['=LOOKUP(2,1/(A1:A3="x"),B1:B3)', 30],
    ['=LARGE((A1:A3="x")*B1:B3,1)', 30],
    ['=INDEX(B1:B3,SMALL(IF(A1:A3="x",ROW(A1:A3)),2))', 30],
    ['=MMULT(TRANSPOSE(B1:B3),B1:B3)', 1400],
    ['=VLOOKUP("x",SORT(A1:B3,2,-1),2,FALSE)', 30],
    ['=XMATCH("y",UNIQUE(A1:A3))', 2],
    ['=PERCENTILE(IF(A1:A3="x",B1:B3),0.5)', 20],
  ]));

  it('work for dates', () => check([
    ['=WEEKDAY(A1:A2)', [[2], [5]]],
    ['=DAYS(A1:A2,A1)', [[0], [17]]],
    ['=SUM(DATEDIF(A1:A2,DATE(2024,3,1),"d"))', 75],
    ['=SUMPRODUCT((MONTH(A1:A3)=2)*1)', 1],
    ['=MONTH(A3)', 1],
    ['=YEAR(A3)', 1900],
    ['=YEAR(0)', 1900],
  ], () => sheet([[day('2024-01-15')], [day('2024-02-01')], [null]])));
});

describe('references that a function works out', () => {
  it('are read as cells', () => check([
    ['=COUNTIF(B2,">0")', 1],
    ['=COUNTIF(INDIRECT("B1:B3"),">10")', 2],
    ['=COUNTIF(OFFSET(B1,0,0,3,1),">10")', 2],
    ['=COUNTBLANK(OFFSET(C1,0,0,3,1))', 1],
    ['=SUMIF(INDEX(A1:B3,0,1),"x",INDEX(A1:B3,0,2))', 40],
    ['=SUM(INDEX(A1:C3,2))', 20],
    ['=SUM(IF(TRUE,A1:B3))', 60],
    ['=SUM(CHOOSE(2,A1:A3,B1:B3))', 60],
    ['=SUM(XLOOKUP("y",A1:A3,A1:C3))', 20],
    ['=ROWS(OFFSET(B1,1,0,2))', 2],
    ['=SUM(OFFSET(B3,0,0,-2,1))', 50],
    ['=SUM(OFFSET(B1:B3,1,0,,1))', 50],
    ['=LET(r,OFFSET(B1,0,0,3),COUNTIF(r,">10"))', 2],
    ['=SUM(IF(TRUE,A1))', 0],
    ['=SUM(IF(TRUE,"a"))', '#VALUE!'],
    ['=INDIRECT("R2C1",FALSE)', 'y'],
    ['=SUM(INDIRECT("R1C2:R3C2",FALSE))', 60],
    ['=OFFSET(A1,0,0,0)', '#REF!'],
    ['=OFFSET(A1,-1,0)', '#REF!'],
    ['=INDEX(A1:C3,4,1)', '#REF!'],
  ]));

  it('extend the third argument of SUMIF to the size of the first', () => {
    check([['=SUMIF(A1:A3,"x",B1)', 40], ['=SUMIF(A1:A3,"x",B1:B2)', 40], ['=AVERAGEIF(A1:A3,"x",B1)', 20]]);
    const { calc, engine, accessor, data } = letters();
    calc('=SUMIF(A1:A3,"x",B1)');
    (data[2] as unknown[])[1] = 100;
    engine.onCellChanged(1, 2, accessor);
    expect(engine.getValue(8, 8)).toBe(110);
  });
});

describe('criteria', () => {
  it('read dates, percentages and numbers in text', () => check([
    ['=COUNTIF(A1:A3,">=2024-02-01")', 2],
    ['=COUNTIF(A1:A3,">=2/1/2024")', 2],
    ['=COUNTIF(A1:A3,"2/1/2024")', 1],
    ['=SUMIFS(B1:B3,A1:A3,">=2/1/2024",A1:A3,"<3/1/2024")', 0.5],
    ['=COUNTIF(B1:B3,"50%")', 1],
    ['=COUNTIF(C1:C3,5)', 2],
    ['=COUNTIF(C1:C3,">4")', 1],
    ['=COUNTIF(C1:C3,"<>5")', 1],
    ['=COUNTIF(C1:C3,D1)', 1],
  ], () => sheet([[day('2024-01-15'), 0.25, '5', null], [day('2024-02-01'), 0.5, 5], [day('2024-03-01'), 1, 0]])));

  it('pass errors on, and leave out text and TRUE', () => {
    const errors = () => sheet([['x', NA], ['y', 2], ['x', 3]]);
    check([
      ['=SUMIF(A1:A3,"x",B1:B3)', '#N/A'], ['=SUMIFS(B1:B3,A1:A3,"x")', '#N/A'], ['=AVERAGEIF(A1:A3,"x",B1:B3)', '#N/A'],
      ['=SUMIF(A1:A3,"y",B1:B3)', 2], ['=COUNTIF(B1:B3,"#N/A")', 1], ['=COUNTIF(B1:B3,">0")', 2], ['=LARGE(B1:B3,1)', '#N/A'], ['=COUNT(B1:B3)', 2],
    ], errors);
    check([['=SUMIF(A1:A3,"x",B1:B3)', 3]], () => sheet([['x', '5'], ['y', 2], ['x', 3]]));
    check([['=SUMIF(A1:A3,"x",B1:B3)', 3]], () => sheet([['x', true], ['y', 2], ['x', 3]]));
  });

  it('give the same answer with and without an index', () => {
    const words = ['x', 'X', 'y', '5', 5, 5.5, true, 'TRUE', '', null, 0, NA, day('2024-02-01'), '2/1/2024', 45323, 'a*', '50%', 0.5, '~', -0];
    const rows = Array.from({ length: 300 }, (_, i) => [words[(i * 7) % words.length], i, words[(i * 11 + 3) % words.length]]);
    const criteria = ['"x"', '"=y"', '5', '"5"', '"5.5"', 'TRUE', '"TRUE"', '""', '"="', '"<>"', '"<>5"', '">4"', '"2/1/2024"', '"#N/A"', '"a~*"', '"?"', '0', 'DATE(2024,2,1)', '"50%"', 'C10'];
    for (const criterion of criteria) {
      const formulas = [`=COUNTIF(A1:A300,${criterion})`, `=SUMIF(A1:A300,${criterion},B1:B300)`, `=COUNTIFS(A1:A300,${criterion},C1:C300,"x")`, `=MATCH(${criterion},A1:A300,0)`, `=XMATCH(${criterion},A1:A300,0,-1)`, `=VLOOKUP(${criterion},A1:B300,2,FALSE)`];
      const alone = formulas.map((formula) => sheet(rows).calc(formula));
      // Every range is read several times here, so the later formulas find an index.
      const { engine, accessor } = sheet(rows);
      const all = [...formulas, ...formulas, ...formulas];
      engine.loadFormulas(all.map((formula, i) => ({ col: 5, row: i, formula })), accessor);
      const together = all.map((_, i) => { const value = engine.getValue(5, i); return value instanceof FormulaError ? value.type : value ?? null; });
      expect([criterion, together]).toEqual([criterion, [...alone, ...alone, ...alone]]);
    }
  });
});

describe('arguments that are left out', () => {
  it('have their default', () => check([
    ['=XLOOKUP("zz",A1:A3,B1:B3,,0)', '#N/A'],
    ['=TEXTBEFORE("aXb","x",,1)', 'a'],
    ['=TEXTAFTER("aXb","x",,1)', 'b'],
    ['=NETWORKDAYS.INTL(DATE(2024,1,1),DATE(2024,1,10),,DATE(2024,1,2))', 7],
    ['=WORKDAY.INTL(DATE(2024,1,1),5,,DATE(2024,1,2))+0', 45300],
    ['=CEILING.MATH(5.5,,1)', 6],
    ['=FLOOR.MATH(5.5,,1)', 5],
    ['=ADDRESS(2,3,4,FALSE)', 'R[2]C[3]'],
    ['=DAYS360(DATE(2023,2,28),DATE(2023,3,31))', 30],
    ['=ADDRESS(2,3,,,"My sheet")', "'My sheet'!$C$2"],
    ['=VLOOKUP("y",A1:B3,2,)', 20],
    ['=IF(FALSE,1,)', 0],
  ]));
});

describe('comparing and sorting', () => {
  it('looks at 15 digits', () => check([
    ['=0.1+0.2=0.3', true], ['=1.1+2.2=3.3', true], ['=IF(1.1*3=3.3,"y","n")', 'y'], ['=0.1+0.2-0.3', 0],
    ['=1=1.0000000000001', false], ['=123456789012345=123456789012346', false], ['=0.3<0.1+0.2', false], ['=1E-20=2E-20', false],
  ]));
  it('puts blanks last and accents next to their letter', () => {
    check([['=SORT(A1:A4)', [['a'], ['b'], ['c'], [0]]], ['=SORT(A1:A4,1,-1)', [['c'], ['b'], ['a'], [0]]]], () => sheet([['b'], [null], ['a'], ['c']]));
    check([['=SORT(A1:A4)', [['a'], ['é'], ['f'], ['z']]], ['="é"<"f"', true], ['="a"="A"', true]], () => sheet([['z'], ['é'], ['a'], ['f']]));
  });
});

describe('numbers typed into a formula, and in cells', () => {
  it('count differently as text or TRUE', () => check([
    ['=SUM("5",1)', 6], ['=MAX("5",1)', 5], ['=AVERAGE("4",2)', 3], ['=SUM("abc",1)', '#VALUE!'], ['=COUNT("5",TRUE,"a")', 2], ['=SUM({"5",TRUE,1})', 1],
    ['=SUM(D1:D5)', 4], ['=STDEV(D1:D5)', Math.SQRT2], ['=GEOMEAN(D1:D5)', Math.sqrt(3)], ['=NPV(0,D1:D5)', 4], ['=MODE(D1:D5)', '#N/A'], ['=MEDIAN(D1:D5)', 2],
    ['=AND(D1:D5)', true], ['=AND(D5)', '#VALUE!'],
  ], () => sheet([[0, 0, 0, 1], [0, 0, 0, true], [0, 0, 0, 3], [0, 0, 0, 'x'], [0, 0, 0, '7']])));
});

describe('text, rounding and characters', () => {
  it('round the number and not its text', () => check([
    ['=FIXED(1.005,2)', '1.01'], ['=FIXED(-1.005,2)', '-1.01'], ['=DOLLAR(1.005)', '$1.01'], ['=DOLLAR(-1234.565)', '($1,234.57)'],
    ['=FIXED(1234567.891,1)', '1,234,567.9'], ['=FIXED(1234.567,-2)', '1,200'], ['=FIXED(1234.5,2,TRUE)', '1234.50'], ['=FIXED(0.1234567,7)', '0.1234567'],
    ['=ROUND(-2.5,0)', -3], ['=ROUND(1.005,2)', 1.01], ['=ROUNDUP(-1.001,2)', -1.01], ['=ROUNDDOWN(-1.999,2)', -1.99], ['=TRUNC(8.9)', 8], ['=ROUND(1234.5,-2)', 1200],
  ]));
  it('go to a multiple', () => check([
    ['=CEILING(5,2)', 6], ['=CEILING(-5,-2)', -6], ['=CEILING(-5,2)', -4], ['=CEILING(5,-2)', '#NUM!'], ['=CEILING(5,0)', 0],
    ['=FLOOR(5,2)', 4], ['=FLOOR(-5,-2)', -4], ['=FLOOR(-5,2)', -6], ['=FLOOR(5,-2)', '#NUM!'], ['=FLOOR(5,0)', '#DIV/0!'], ['=FLOOR(0,0)', 0],
    ['=CEILING.MATH(-5.5,2)', -4], ['=CEILING.MATH(-5.5,2,1)', -6], ['=FLOOR.MATH(-5.5,2)', -6], ['=FLOOR.MATH(-5.5,2,1)', -4], ['=CEILING.MATH(24.3,-5)', 25],
    ['=EVEN(-1)', -2], ['=ODD(0)', 1], ['=MROUND(5,-2)', '#NUM!'], ['=MROUND(6.05,0.1)', 6.1],
  ]));
  it('are those of Windows below 256, and Unicode above', () => check([
    ['=CODE(CHAR(128))', 128], ['=CHAR(128)', '€'], ['=CODE("€")', 128], ['=CHAR(153)', '™'], ['=CHAR(233)', 'é'], ['=CODE("é")', 233], ['=CODE("漢")', 63],
    ['=CHAR(256)', '#VALUE!'], ['=CHAR(0)', '#VALUE!'], ['=UNICHAR(8364)', '€'], ['=UNICODE("😀")', 0x1f600], ['=UNICHAR(128512)', '😀'], ['=UNICHAR(55296)', '#VALUE!'],
  ]));
  it('read numbers with other separators', () => check([
    ['=NUMBERVALUE("2.500,27",",",".")', 2500.27], ['=NUMBERVALUE("9%%")', 0.0009], ['=NUMBERVALUE("1 234.5")', 1234.5], ['=NUMBERVALUE("")', 0],
    ['=NUMBERVALUE("1.2.3")', '#VALUE!'], ['=NUMBERVALUE("1.2,3")', '#VALUE!'], ['=NUMBERVALUE("%5")', '#VALUE!'], ['=NUMBERVALUE("x")', '#VALUE!'],
  ]));
  it('write large and small numbers as in cells', () => check([
    ['=1E+21&""', '1E+21'], ['=1.5E-10&""', '0.00000000015'], ['=1.5E-19&""', '1.5E-19'], ['=1234567890&""', '1234567890'],
  ]));
  it('find, replace and join', () => check([
    ['=SUBSTITUTE("a-b-c","-","+",2)', 'a-b+c'], ['=SUBSTITUTE("a-b-c","-","+",3)', 'a-b-c'], ['=SUBSTITUTE("a-b","-","+",0)', '#VALUE!'], ['=SUBSTITUTE("aaa","a","")', ''],
    ['=FIND("b","abab",3)', 4], ['=FIND("","abc")', 1], ['=FIND("a","abc",5)', '#VALUE!'], ['=SEARCH("B?","abab")', 2], ['=SEARCH("z","abab")', '#VALUE!'],
    ['=REPLACE("abcdef",2,3,"X")', 'aXef'], ['=REPLACE("abc",0,1,"X")', '#VALUE!'], ['=LEFT("abc")', 'a'], ['=RIGHT("abc",2)', 'bc'], ['=RIGHT("abc",0)', ''], ['=MID("abc",2,9)', 'bc'], ['=LEFT("abc",-1)', '#VALUE!'],
    ['=TEXTJOIN("-",TRUE,A1:C3)', 'x-10-y-y-20-x-x-30'], ['=TEXTJOIN("-",FALSE,A3:C3)', 'x-30-'], ['=TEXTJOIN("-",TRUE,IF(B1:B3>15,A1:A3,""))', 'y-x'], ['=TEXTJOIN(",",TRUE,OFFSET(A1,0,0,3,1))', 'x,y,x'],
  ]));
  it('answer powers and logarithms of the edges', () => check([
    ['=0^0', '#NUM!'], ['=POWER(0,0)', '#NUM!'], ['=0^-1', '#DIV/0!'], ['=POWER(0,-1)', '#DIV/0!'], ['=LOG(1000)', 3], ['=LOG(8,2)', 3], ['=LOG(8,1)', '#DIV/0!'], ['=LOG(0)', '#NUM!'], ['=LN(EXP(2))', 2], ['=MOD(-3,2)', 1],
    ['=GCD(24,36)', 12], ['=LCM(4,6)', 12], ['=LCM(4,0)', 0], ['=COMBIN(5,2)', 10], ['=COMBIN(2,5)', '#NUM!'], ['=PERMUT(5,2)', 20], ['=FACT(5.9)', 120], ['=FACT(171)', '#NUM!'],
  ]));
  it('pay back loans', () => check([
    ['=PMT(0.05/12,360,200000)', -1073.643246], ['=PMT(0,10,1000)', -100], ['=PMT(0.1,3,1000,,1)', -365.558912], ['=FV(0.06/12,10,-200,-500,1)', 2581.403374], ['=FV(0,10,-200,-500)', 2500],
    ['=PV(0.08/12,240,500)', -59777.145851], ['=NPER(0.01,-100,1000)', 10.588644], ['=NPER(0,-100,1000)', 10], ['=RATE(48,-200,8000)*12', 0.092418], ['=SLN(30000,7500,10)', 2250], ['=SLN(1,1,0)', '#DIV/0!'],
  ].map(([formula, expected]) => [`=ROUND(${String(formula).slice(1)},6)`, expected] as const)));
});

describe('lookups in values that are out of order', () => {
  // 9700, text, text, 160726, 204100
  const rates = () => sheet([[9700, 'a'], ['xyz', 'b'], ['xyz', 'c'], [160726, 'd'], [204100, 'e'], [1, 'f']]);
  it('look where a binary search looks', () => check([
    ['=XLOOKUP(46523,A1:A6,B1:B6,"none",1,2)', 'b'], ['=XLOOKUP(46523,A1:A6,B1:B6,"none",-1,2)', 'a'], ['=XLOOKUP(204100,A1:A5,B1:B5,"none",0,2)', 'none'], ['=XLOOKUP(5,A1:A6,B1:B6,"none",0,2)', 'none'],
    ['=XMATCH(2,{3;2;1},0,-2)', 2], ['=XMATCH(2.5,{3;2;1},-1,-2)', 2], ['=XMATCH(2.5,{3;2;1},1,-2)', 1], ['=XLOOKUP("x*",A1:A6,B1:B6,"none",2,2)', '#VALUE!'],
    ['=MATCH(200000,A1:A5)', 4], ['=MATCH(9700,A1:A5)', 1], ['=MATCH("xyz",A1:A5)', 3], ['=LOOKUP(2,1/(A1:A6<5),B1:B6)', 'f'], ['=MATCH(5,{1,2,2,9,9},1)', 3], ['=MATCH(5,{9,7,5,5,1},-1)', 4],
  ], rates));
});

describe('ranges and cells that hold something else', () => {
  it('count for what they are', () => {
    const { calc, engine, accessor } = sheet([[1, 'text'], [2, null], [3, '']]);
    engine.setFormula(2, 0, '=1/0', accessor);
    engine.setFormula(2, 1, '=""', accessor);
    expect(['=COUNTIF(C1:C3,1/0)', '=COUNTIF(C1:C3,"#DIV/0!")', '=SUMIF(C1:C3,1/0,A1:A3)', '=COUNTA(B1:C3)', '=COUNTBLANK(B1:C3)', '=ISBLANK(C2)', '=ISBLANK(B3)', '=+B1', '=T(B1:B3)', '=N(A2:A3)', '=RANK(2,(A1,A2:A3))', '=C2+1', '=B3+1'].map(calc))
      .toEqual([1, 1, 1, 3, 4, false, true, 'text', 'text', 2, 2, '#VALUE!', 1]);
  });
  it('are not numbers for a matrix', () => check([
    ['=MDETERM(A1:B2)', '#VALUE!'], ['=MMULT(B1:B2,{1,2})', [[10, 20], [20, 40]]], ['=MMULT(C2:C3,{1,2})', '#VALUE!'], ['=MINVERSE({1,2;3,TRUE})', '#VALUE!'],
  ]));
  it('names of other sheets go with a sheet in front', () => {
    const { calc, engine, accessor } = sheet([[1]]);
    engine.registerSheet('Data', accessor, { Rate: '0.25' });
    expect([calc('=Data!Rate*4'), calc('=Rate*4')]).toEqual([1, '#NAME?']);
  });
  it('SUBTOTAL leaves out what a filter hides, and with 101 to 111 all that is hidden', () => {
    const { engine, accessor } = sheet([[1], [2], [4], [8]]);
    const filtered: IGridDataAccessor = { ...accessor, isRowHidden: (row) => row === 1 || row === 2, isRowFiltered: (row) => row === 1 };
    const calc = (formula: string) => { engine.setFormula(3, 9, formula, filtered); return engine.getValue(3, 9); };
    expect([calc('=SUBTOTAL(9,A1:A4)'), calc('=SUBTOTAL(109,A1:A4)'), calc('=SUM(A1:A4)')]).toEqual([13, 9, 15]);
  });
});

describe('formulas that depend on themselves', () => {
  const NO_DATA: IGridDataAccessor = { getCellValue: () => null, getRowCount: () => 9, getColumnCount: () => 9 };
  it('come closer each time, when that is asked for', () => {
    const engine = new FormulaEngine({ iterations: { count: 100, maxChange: 1e-9 } });
    engine.setFormula(0, 0, '=0.1*(6+A2)', NO_DATA);
    engine.setFormula(0, 1, '=6+A1', NO_DATA);
    engine.setFormula(0, 2, '=A2*2', NO_DATA);
    expect([0, 1, 2].map((row) => Math.round((engine.getValue(0, row) as number) * 1e6) / 1e6)).toEqual([1.333333, 7.333333, 14.666667]);
  });
  it('stop after so many times, and go on from there', () => {
    const engine = new FormulaEngine({ iterations: { count: 3, maxChange: 0.001 } });
    engine.setFormula(0, 0, '=A1+1', NO_DATA);
    expect(engine.getValue(0, 0)).toBe(3);
    engine.recalcAll(NO_DATA);
    expect(engine.getValue(0, 0)).toBe(6);
  });
  it('are an error otherwise', () => {
    const engine = new FormulaEngine();
    engine.setFormula(0, 0, '=A1+1', NO_DATA);
    expect(engine.getValue(0, 0)).toMatchObject({ type: '#CIRC!' });
  });
});

it('INDIRECT in one formula does not make the others calculate twice', () => {
  const { engine, accessor } = sheet([[1], [2]]);
  let calls = 0;
  engine.registerFunction('TICK', { minArgs: 1, maxArgs: 1, evaluate: (args, context, evaluator) => { calls++; return evaluator.evaluate(args[0] as never, context); } });
  engine.loadFormulas([{ col: 2, row: 0, formula: '=TICK(A1)' }, { col: 3, row: 0, formula: '=INDIRECT("C1")+1' }, { col: 4, row: 0, formula: '=C1+D1' }], accessor);
  expect([engine.getValue(4, 0), calls]).toEqual([3, 1]);
});
