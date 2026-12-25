import { all, testCases } from './cases';

testCases('statistics, values of SciPy', [
  ['T.TEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1},2,1)', 0.19601578492528204],
  ['TTEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1},1,2)', 0.09599794338019811],
  ['T.TEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1},2,3)', 0.20229392336867796],
  ['F.TEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1})', 0.012763404751747401],
  ['Z.TEST({3,6,7,8,6,5,4,2,1,9},4)', 0.09057419685136386],
  ['ZTEST({3,6,7,8,6,5,4,2,1,9},6,2)', 0.9226355382573108],
  ['CHISQ.TEST({58,35;11,25;10,23},{45.35,47.65;17.56,18.44;16.09,16.91})', 0.0003081920170083095],
  ['SKEW({3,4,5,2,3,4,5,6,4,7})', 0.3595430714067974],
  ['SKEW.P({3,4,5,2,3,4,5,6,4,7})', 0.30319333935414394],
  ['KURT({3,4,5,2,3,4,5,6,4,7})', -0.15179963720841405],
  ['GEOMEAN({3,4,5,2,3,4,5,6,4,7})', 4.057552780441772],
  ['HARMEAN({3,4,5,2,3,4,5,6,4,7})', 3.807796917497733],
  ['AVEDEV({3,4,5,2,3,4,5,6,4,7})', 1.1599999999999997],
  ['DEVSQ({3,4,5,2,3,4,5,6,4,7})', 20.1],
  ['TRIMMEAN({3,4,5,2,3,4,5,6,4,7},0.2)', 4.25],
  ['STEYX({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1})', 2.768704765439449],
  ['PEARSON({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1})', 0.10182008678393427],
  ['COVARIANCE.S({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1})', 1.8194444444444444],
  ['COVAR({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1})', 1.6172839506172838],
  ['PERCENTILE.EXC({1,2,3,6,6,6,7,8,9},0.3)', 2.9999999999999996],
  ['QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49},1)', 15.0],
]);

testCases('ranks and percentages, from the documentation', [
  ['PERCENTRANK.INC({13,12,11,8,4,3,2,1,1,1},2)', 0.333],
  // Cut off after three digits, not rounded: LibreOffice gives 0.667.
  ['PERCENTRANK.INC({13,12,11,8,4,3,2,1,1,1},8)', 0.666],
  ['PERCENTRANK({13,12,11,8,4,3,2,1,1,1},5)', 0.583],
  ['PERCENTRANK.INC({1,2,3},4)', '#N/A'],
  ['PERCENTRANK.INC({1,2,3},2,0)', '#NUM!'],
  ['PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9},7)', 0.7],
  ['PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9},5.43)', 0.381],
  ['PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9},5.43,1)', 0.3],
  ['PERCENTILE.EXC({1,2,3,6,6,6,7,8,9},0.01)', '#NUM!'],
  ['PERCENTILE.EXC({1,2,3},1)', '#NUM!'],
  ['QUARTILE.EXC({1,2,3,4,5},4)', '#NUM!'],
  ['PROB({0,1,2,3},{0.2,0.3,0.1,0.4},2)', 0.1],
  ['PROB({0,1,2,3},{0.2,0.3,0.1,0.4},1,3)', 0.8],
  ['PROB({0,1},{0.2,0.3},1)', '#NUM!'],
  ['PROB({0,1,2},{0.5,0.5},1)', '#N/A'],
  ['FREQUENCY({79,85,78,85,50,81,95,88,97},{70,79,89})', [[1], [2], [4], [2]]],
  ['MODE.MULT({1,2,3,4,3,2,1,2,3,5,6,1})', [[1], [2], [3]]],
  ['MODE.MULT({1,2,3})', '#N/A'],
  ['GEOMEAN({1,0})', '#NUM!'],
  ['HARMEAN({1,-1})', '#NUM!'],
  ['TRIMMEAN({1,2,3},1)', '#NUM!'],
  ['SKEW({1,2})', '#DIV/0!'],
  ['SKEW({2,2,2})', '#DIV/0!'],
  ['KURT({1,2,3})', '#DIV/0!'],
  ['F.TEST({1,2},{3,3})', '#DIV/0!'],
  ['T.TEST({1,2,3},{1,2},2,1)', '#N/A'],
  ['T.TEST({1,2},{1,3},3,1)', '#NUM!'],
  ['CHISQ.TEST({1,2},{1,2,3})', '#N/A'],
  ['PEARSON({1,2},{3,3})', '#DIV/0!'],
  ['COVARIANCE.S({1},{2})', '#DIV/0!'],
], { precision: 1e-12 });

// Text and TRUE in cells: left out, except by the functions whose name ends in A.
testCases('statistics of cells', [
  ['AVERAGEA(A1:A6)', 1.4],
  ['MAXA(A1:A6)', 3],
  ['MINA(A1:A6)', 0],
  ['MAXA(A4,A5)', 1],
  ['MINA(A5)', 0],
  ['AVERAGEA(A5)', '#DIV/0!'],
  ['VARPA(A1:A6)', 1.04],
  ['VARA(A1:A6)', 1.3],
  ['STDEVA(A1:A6)', Math.sqrt(1.3)],
  ['STDEVPA(A1:A6)', Math.sqrt(1.04)],
  ['STDEVA(A1)', '#DIV/0!'],
  ['DEVSQ(A1:A6)', 2],
  ['AVEDEV(A1:A6)', 2 / 3],
  ['GEOMEAN(A1:A6)', Math.cbrt(6)],
  // Excel, unlike LibreOffice, gives #VALUE! for text that is typed in.
  ['AVERAGEA(1,"x")', '#VALUE!'],
  ['AVERAGEA(1,TRUE,"4")', 2],
  // A pair counts when both cells are numbers.
  ['COVARIANCE.P(A1:A6,B1:B6)', 2.5],
  ['STEYX(A1:A6,B1:B6)', '#DIV/0!'],
  ['DEVSQ(C1:C6)', '#N/A'],
  ['DEVSQ(A3:A5)', '#NUM!'],
], { cells: [[1, 10, 1], [2, 20, '#N/A'], ['x', 5], [true, 5], [null, 5], [3, 'y']] });

// Exact answers, worked out by hand, and an example of the documentation.
testCases('regression', [
  ['LINEST({1;9;5;7},{0;4;2;3})', [[2, 1]]],
  ['LINEST({2;4;6},{1;2;3},FALSE)', [[2, 0]]],
  ['LINEST({1;2;4},{1;2;3},TRUE,TRUE)', [[1.5, -2 / 3], [Math.sqrt(1 / 12), Math.sqrt(7 / 18)], [27 / 28, Math.sqrt(1 / 6)], [27, 1], [4.5, 1 / 6]]],
  ['LINEST({1;2;4;7})', [[2, -1.5]]],
  ['LOGEST({2;4;8},{1;2;3})', [[2, 1]]],
  ['LOGEST({2;0;8},{1;2;3})', '#NUM!'],
  ['TREND({1;9;5;7},{0;4;2;3},{5;8})', [[11], [17]]],
  ['TREND({2,4,6},{1,2,3},{4,5})', [[8, 10]]],
  ['GROWTH({2;4;8},{1;2;3},{4;0})', [[16], [1]]],
  ['TREND({3;5;9;11},{1,0;0,1;2,1;1,2},{3,3})', [[19]]],
  ['LINEST({1;2;3},{1;2})', '#REF!'],
  ['LINEST({1;"x"},{1;2})', '#VALUE!'],
]);

testCases('AGGREGATE', [
  ['AGGREGATE(9,6,A1:A4)', 9],
  ['AGGREGATE(9,4,A1:A4)', '#N/A'],
  ['AGGREGATE(14,6,A1:A4,2)', 3],
  ['AGGREGATE(14,6,A1:A4)', '#VALUE!'],
  ['AGGREGATE(16,6,{1,2,3,4,5},0.5)', 3],
  ['AGGREGATE(20,6,A1:A4)', '#VALUE!'],
  ['AGGREGATE(1,8,A1:A4)', '#VALUE!'],
  ['AGGREGATE(14,6,{1,5,3}/{1,0,1},1)', 3],
], { cells: [[1], ['#N/A'], [3], [5]] });

testCases('statistics, wrong arguments', [
  ...all('#VALUE!', `
    TRIMMEAN({1,2,3},"x")
    PERCENTILE.EXC({1,2,3},"x")`),
  ['PERCENTILE.EXC(#N/A,0.5)', '#N/A'],
]);
