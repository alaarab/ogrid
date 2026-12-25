import { all, testCases, type Case } from './cases';

testCases('engineering and trigonometry, values of mpmath', [
  ['BESSELI(1.5,1)', 0.9816664285779075],
  ['BESSELJ(1.9,2)', 0.32992572769238726],
  ['BESSELK(1.5,1)', 0.2773878004568438],
  ['BESSELY(2.5,1)', 0.1459181379667858],
  ['BESSELJ(100,0)', 0.019985850304223122],
  ['BESSELJ(-5.5,5)', -0.32092473714768754],
  ['BESSELI(-20,3)', -34592416.34091962],
  ['BESSELY(0.01,5)', -2444635204829.7114],
  ['BESSELK(20,0)', 5.741237815336525e-10],
  ['BESSELY(350,20)', -0.03742241138469466],
  ['ERF(0.745)', 0.7079289200957377],
  ['ERF(1,2)', 0.15262147206923787],
  ['ERF.PRECISE(-0.3)', -0.32862675945912745],
  ['ERFC(1)', 0.15729920705028513],
  ['ERFC.PRECISE(15)', 7.212994172451207e-100],
  ['ERF(1E-20)', 1.1283791670955125e-20],
  ['ASINH(-2.5)', -1.6472311463710958],
  ['ACOSH(10)', 2.993222846126381],
  ['ATANH(0.76159416)', 1.0000000096297197],
  ['ACOTH(6)', 0.16823611831060648],
  ['SINH(1E-10)', 1e-10],
  ['COSH(4)', 27.308232836016487],
  ['TANH(-2)', -0.9640275800758169],
  ['COTH(2)', 1.0373147207275482],
  ['SECH(2)', 0.26580222883407967],
  ['CSCH(1.5)', 0.4696424405952246],
  ['COT(30)', -0.15611995216165922],
  ['SEC(45)', 1.9035944074044246],
  ['CSC(15)', 1.5377805615408535],
  ['SQRTPI(2)', 2.5066282746310007],
  ['ACOT(-1)', 3 * Math.PI / 4],
  ['ACOT(0)', Math.PI / 2],
]);

testCases('numbers with another base', [
  ['BIN2DEC("1111111111")', -1],
  ['BIN2HEX("11111011",4)', '00FB'],
  ['BIN2OCT("1100100")', '144'],
  ['DEC2BIN(-100)', '1110011100'],
  ['DEC2BIN(9.9,4)', '1001'],
  ['DEC2HEX(-54)', 'FFFFFFFFCA'],
  ['DEC2HEX(549755813887)', '7FFFFFFFFF'],
  ['DEC2OCT(-100)', '7777777634'],
  ['HEX2BIN("FFFFFFFE00")', '1000000000'],
  ['HEX2DEC("FFFFFFFF5B")', -165],
  ['HEX2DEC("a5")', 165],
  ['HEX2OCT("3B4E")', '35516'],
  ['OCT2BIN("7777777000")', '1000000000'],
  ['OCT2DEC("7777777533")', -165],
  ['OCT2HEX("7777777533")', 'FFFFFFFF5B'],
  // A negative number has ten digits, whatever the number of places.
  ['DEC2HEX(-54,2)', 'FFFFFFFFCA'],
  ['HEX2DEC(A1)', 0],
  ['HEX2DEC(A1:A3)', [[0], [10], [255]]],
  ['BASE(100,16)', '64'],
  ['BASE(15,2,10)', '0000001111'],
  ['DECIMAL("zap",36)', 45745],
  ['DECIMAL("FF",16)', 255],
  ['BITAND(13,25)', 9],
  ['BITOR(23,10)', 31],
  ['BITXOR(5,3)', 6],
  ['BITXOR(281474976710655,1)', 281474976710654],
  ['BITLSHIFT(4,2)', 16],
  ['BITLSHIFT(4,-1)', 2],
  ['BITRSHIFT(13,2)', 3],
  ['DELTA(5,4)', 0],
  ['DELTA(0)', 1],
  ['GESTEP(5,4)', 1],
  ['GESTEP(-1)', 0],
], { cells: [[null], ['A'], ['FF']] });

testCases('CONVERT', [
  ['CONVERT(1,"lbm","kg")', 0.45359237],
  ['CONVERT(68,"F","C")', 20],
  ['CONVERT(0,"C","K")', 273.15],
  ['CONVERT(-40,"C","F")', -40],
  ['CONVERT(1,"mi","km")', 1.609344],
  ['CONVERT(1,"Nmi","m")', 1852],
  ['CONVERT(1,"day","mn")', 1440],
  ['CONVERT(1,"byte","bit")', 8],
  ['CONVERT(1,"kibyte","byte")', 1024],
  ['CONVERT(1,"gal","l")', 3.785411784],
  ['CONVERT(1,"m2","cm2")', 10000],
  ['CONVERT(1,"ft^2","in^2")', 144],
  ['CONVERT(1,"HP","W")', 745.6998715822702],
  ['CONVERT(A1,"m","km")', 0],
  ['CONVERT(2.5,"ft","sec")', '#N/A'],
  ['CONVERT(1,"KM","m")', '#N/A'],
  ['CONVERT(1,"kft","m")', '#N/A'],
  ['CONVERT("x","m","km")', '#VALUE!'],
  ['CONVERT(1,"constructor","m")', '#N/A'],
], { cells: [[null]] });

testCases('complex numbers', [
  ['COMPLEX(3,4)', '3+4i'],
  ['COMPLEX(0,1,"j")', 'j'],
  ['COMPLEX(0,-1)', '-i'],
  ['COMPLEX(1,0)', '1'],
  ['COMPLEX(1,1,"I")', '#VALUE!'],
  ['IMREAL("6-9i")', 6],
  ['IMAGINARY("0-j")', -1],
  ['IMAGINARY(4)', 0],
  ['IMABS("5+12i")', 13],
  ['IMARGUMENT("3+4i")', Math.atan2(4, 3)],
  ['IMARGUMENT("-1")', Math.PI],
  ['IMCONJUGATE("3+4i")', '3-4i'],
  ['IMSUM("3+4i","5-3i")', '8+i'],
  ['IMSUM(A1:A2,1)', '4+4i'],
  ['IMSUB("13+4i","5+3i")', '8+i'],
  ['IMPRODUCT("3+4i","5-3i")', '27+11i'],
  ['IMDIV("-238+240i","10+24i")', '5+12i'],
  ['IMSQRT("1+i")', '1.09868411346781+0.455089860562227i'],
  ['IMLN("3+4i")', '1.6094379124341+0.927295218001612i'],
  ['IMPOWER("i",2)', '-1+1.22464679914735E-16i'],
  ['IMABS(IMSUB(IMEXP("1+i"),"1.46869393991589+2.28735528717884i"))<1E-13', true],
  ['IMABS(IMSUB(IMSIN("4+3i"),"-7.61923172032141-6.548120040911i"))<1E-13', true],
  ['IMABS(IMSUB(IMCOSH("4+3i"),"-27.0349456030742+3.85115333481178i"))<1E-12', true],
  ['IMABS(IMSUB(IMCOT("4+3i"),"0.0049011823943045-0.999266927805902i"))<1E-13', true],
  // The documentation has a plus here. 1 / cos(4 + 3i) has a minus.
  ['IMAGINARY(IMSEC("4+3i"))<0', true],
], { cells: [['3+4i'], [null]] });

testCases('engineering, #NUM!', [
  ...all('#NUM!', `
    BIN2DEC("12")
    BIN2DEC("11111111111")
    BIN2HEX("11111011",1)
    DEC2BIN(512)
    DEC2BIN(-513)
    DEC2HEX(1,11)
    HEX2BIN("200")
    HEX2DEC("G")
    OCT2DEC("8")
    BASE(-1,2)
    BASE(1,37)
    DECIMAL("9",8)
    BITAND(-1,1)
    BITAND(1.5,1)
    BITAND(281474976710656,1)
    BITLSHIFT(1,54)
    BESSELJ(1,-1)
    BESSELK(0,1)
    BESSELY(-1,1)
    IMABS("x")
    IMSUM("3+4k")
    IMDIV("1","0")
    IMLN("0")
    ACOSH(0.5)
    ATANH(1)
    ACOTH(1)
    COT(134217728)
    SQRTPI(-1)`),
  ...all('#VALUE!', `
    DEC2BIN(TRUE)
    DEC2BIN("x")
    BESSELJ("x",1)
    IMSUM("3+4i","3+4j")
    DELTA("x")
    COSH("x")`),
  ...all('#DIV/0!', `
    COT(0)
    CSC(0)
    COTH(0)`),
  ['HEX2DEC(#N/A)', '#N/A'],
]);

testCases('mathematics', [
  ...(['CDXCIX', 'LDVLIV', 'XDIX', 'VDIV', 'ID'].map((roman, form): Case => [`ROMAN(499,${form})`, roman])),
  ['ROMAN(0)', ''],
  ['ROMAN(3999)', 'MMMCMXCIX'],
  ['ROMAN(4000)', '#VALUE!'],
  ['ROMAN(-1)', '#VALUE!'],
  ['ARABIC("mcmxii")', 1912],
  ['ARABIC("-LVII")', -57],
  ['ARABIC("")', 0],
  ['ARABIC("ABC")', '#VALUE!'],
  ['COMBINA(4,3)', 20],
  ['COMBINA(0,0)', 1],
  ['PERMUTATIONA(3,2)', 9],
  ['PERMUTATIONA(0,0)', 1],
  ['FACTDOUBLE(7)', 105],
  ['FACTDOUBLE(6.9)', 48],
  ['FACTDOUBLE(-1)', 1],
  ['FACTDOUBLE(-2)', '#NUM!'],
  ['MULTINOMIAL(2,3,4)', 1260],
  ['MULTINOMIAL(-1)', '#NUM!'],
  ['CEILING.PRECISE(-4.3)', -4],
  ['CEILING.PRECISE(-4.3,-2)', -4],
  ['ISO.CEILING(4.3,2)', 6],
  ['FLOOR.PRECISE(-3.2,-1)', -4],
  ['FLOOR.PRECISE(3.2,0)', 0],
  ['CEILING.MATH(-5.5,2,-1)', -6],
  ['FLOOR.MATH(-5.5,2,-1)', -4],
  ['SUMX2MY2({2,3,9},{6,5,11})', -88],
  ['SUMX2PY2({2,3},{6,5})', 74],
  ['SUMXMY2({2,3},{6,5})', 20],
  ['SUMXMY2({2,3},{6,5,1})', '#N/A'],
  ['SUMXMY2(A1:A3,B1:B3)', 9],
  // Excel, unlike its documentation, gives this when no pair is left.
  ['SUMXMY2(A2,B2)', '#DIV/0!'],
  ['SERIESSUM(2,1,2,{1,1,1})', 42],
  ['SERIESSUM(2,1,2,A1:A2)', '#VALUE!'],
  ['MUNIT(2)', [[1, 0], [0, 1]]],
  ['MUNIT(0)', '#VALUE!'],
  ['PERCENTOF({1,2},{1,2,3,4})', 0.3],
], { cells: [[1, 4], ['x', 2], [true, 3]] });
