import { Worker } from 'node:worker_threads';
import { excelFunctions } from '../../excel-functions';
import { FormulaEngine } from '../../formulaEngine';
import { all, testCases, type Case } from './cases';

it('rejects payment periods too large to advance', async () => {
  const worker = new Worker(new URL('./cumulative.worker.ts', import.meta.url));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const results = await new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Cumulative payments timed out after one second')), 1000);
      worker.once('error', reject);
      worker.once('message', resolve);
    });
    expect(results).toEqual(['#NUM!', '#NUM!']);
  } finally {
    clearTimeout(timer);
    void worker.terminate();
  }
});

it('charges both endpoints of a payment interval against the work limit', () => {
  const engine = new FormulaEngine({ customFunctions: excelFunctions, limits: { maxWork: 100 } });
  engine.loadFormulas([{ col: 0, row: 0, formula: '=CUMIPMT(0.01,101,100,1,101,0)' }]);
  expect(engine.getValue(0, 0)).toMatchObject({ type: '#VALUE!' });
});

// The examples of Excel's documentation, with the digits it gives.
testCases('financial functions, from the documentation', [
  ['PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,2,0)', 94.63436162],
  ['PRICEDISC(DATE(2008,2,16),DATE(2008,3,1),0.0525,100,2)', 99.79583333],
  ['PRICEMAT(DATE(2008,2,15),DATE(2008,4,13),DATE(2007,11,11),0.061,0.061,0)', 99.98449888],
  ['ACCRINT(39508,39691,39569,0.1,1000,2,0)', 16.66666667],
  ['ACCRINT(DATE(2008,3,5),39691,39569,0.1,1000,2,0,FALSE)', 15.55555556],
  ['ACCRINT(DATE(2008,4,5),39691,39569,0.1,1000,2,0,TRUE)', 7.222222222],
  ['ACCRINTM(39539,39614,0.1,1000,3)', 20.54794521],
  ['RECEIVED(DATE(2008,2,15),DATE(2008,5,15),1000000,0.0575,2)', 1014584.654],
  ['INTRATE(DATE(2008,2,15),DATE(2008,5,15),1000000,1014420,2)', 0.05768],
  ['ODDFPRICE(DATE(2008,11,11),DATE(2021,3,1),DATE(2008,10,15),DATE(2009,3,1),0.0785,0.0625,100,2,1)', 113.5977175],
  ['ODDFYIELD(DATE(2008,11,11),DATE(2021,3,1),DATE(2008,10,15),DATE(2009,3,1),0.0575,84.5,100,2,0)', 0.07724554160],
  ['ODDLPRICE(DATE(2008,2,7),DATE(2008,6,15),DATE(2007,10,15),0.0375,0.0405,100,2,0)', 99.87828601],
  ['COUPDAYBS(DATE(2011,1,25),DATE(2011,11,15),2,1)', 71],
  ['COUPDAYS(DATE(2011,1,25),DATE(2011,11,15),2,1)', 181],
  ['COUPDAYSNC(DATE(2011,1,25),DATE(2011,11,15),2,1)', 110],
  ['COUPNCD(DATE(2011,1,25),DATE(2011,11,15),2,1)', '2011-05-15'],
  ['COUPPCD(DATE(2011,1,25),DATE(2011,11,15),2,1)', '2010-11-15'],
  ['COUPNUM(DATE(2007,1,25),DATE(2008,11,15),2,1)', 4],
  ['TBILLPRICE(DATE(2008,3,31),DATE(2008,6,1),0.09)', 98.45],
  ['AMORLINC(2400,39679,39813,300,1,0.15,1)', 360],
  ...[330, 776, 485, 303, 190, 158, 0, 0].map((amount, period): Case => [`AMORDEGRC(2400,39679,39813,300,${period},0.15,1)`, amount]),
  ['VDB(2400,300,10,0,0.875,1.5)', 315],
  ['SYD(30000,7500,10,1)', 4090.909091],
  ['XIRR({-10000,2750,4250,3250,2750},{39448,39508,39751,39859,39904},0.1)', 0.373362535],
  ['XNPV(0.09,{-10000,2750,4250,3250,2750},{39448,39508,39751,39859,39904})', 2086.647602],
  ['CUMIPMT(0.0075,360,125000,13,24,0)', -11135.23213],
  ['CUMPRINC(0.0075,360,125000,13,24,0)', -934.1071234],
  ['PDURATION(0.025,2000,2200)', 3.859866163],
  ['ISPMT(0.1/12,1,36,8000000)', -64814.81481],
  ['DOLLARDE(1.02,16)', 1.125],
  ['DOLLARDE(1.1,32)', 1.3125],
  ['DOLLARFR(1.125,16)', 1.02],
], { precision: 1e-8 });

// Here the documentation has only a few digits.
testCases('financial functions, from the documentation, rounded', [
  ['YIELD(DATE(2008,2,15),DATE(2016,11,15),0.0575,95.04287,100,2,0)', 0.065],
  ['DURATION(DATE(2018,7,1),DATE(2048,1,1),0.08,0.09,2,1)', 10.9191453],
  ['MDURATION(DATE(2008,1,1),DATE(2016,1,1),0.08,0.09,2,1)', 5.73567],
  ['YIELDDISC(DATE(2008,2,16),DATE(2008,3,1),99.795,100,2)', 0.052823],
  ['YIELDMAT(DATE(2008,3,15),DATE(2008,11,3),DATE(2007,11,8),0.0625,100.0123,0)', 0.060954],
  ['ODDLYIELD(DATE(2008,4,20),DATE(2008,6,15),DATE(2007,12,24),0.0375,99.875,100,2,0)', 0.0451922],
  ['TBILLEQ(DATE(2008,3,31),DATE(2008,6,1),0.0914)', 0.094151],
  ['TBILLYIELD(DATE(2008,3,31),DATE(2008,6,1),98.45)', 0.091417],
  ['DB(1000000,100000,6,1,7)', 186083.33],
  ['DB(1000000,100000,6,7,7)', 15845.10],
  ['VDB(2400,300,120,6,18)', 396.31],
  ['VDB(2400,300,120,6,18,1.5)', 311.81],
], { precision: 1e-5 });

// Worked out by hand.
testCases('financial functions, simple amounts', [
  ['CUMIPMT(0.01,1,100,1,1,0)', -1],
  ['CUMPRINC(0.01,1,100,1,1,0)', -100],
  ['DDB(1000,0,10,1)', 200],
  ['DDB(1000,900,10,1)', 100],
  ['RRI(2,100,121)', 0.1],
  ['FVSCHEDULE(1,{0.1,0.2})', 1.32],
  ['FVSCHEDULE(100,A1:A3)', 110],
  ['MIRR({-100,60,60},0.1,0)', Math.sqrt(1.2) - 1],
  ['EFFECT(0.1,2)', 0.1025],
  ['NOMINAL(0.1025,2)', 0.1],
  ['VDB(100,0,2,0,2)', 100],
  ['VDB(100,10,2,1,1)', 0],
  ['DISC(DATE(2023,1,1),DATE(2024,1,1),90,100,0)', 0.1],
  // One coupon period to go: simple interest.
  ['PRICE(DATE(2023,7,1),DATE(2024,1,1),0.1,0.1,100,2,0)', 100],
  // A price at a yield of 0 is what is still paid.
  ['PRICE(DATE(2022,1,1),DATE(2024,1,1),0.1,0,100,2,0)', 120],
  ['COUPNCD(DATE(2023,2,28),DATE(2024,8,31),2,0)', '2023-08-31'],
], { cells: [[0.1], [null], [0]], precision: 1e-12 });

testCases('financial functions, #NUM!', all('#NUM!', `
  PRICE(DATE(2017,11,15),DATE(2008,2,15),0.0575,0.065,100,2,0)
  PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,3,0)
  PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,2,5)
  PRICE(DATE(2008,2,15),DATE(2017,11,15),-1,0.065,100,2,0)
  YIELD(DATE(2008,2,15),DATE(2017,11,15),0.05,0,100,2,0)
  COUPNUM(DATE(2008,2,15),DATE(2008,2,15),2)
  DISC(DATE(2008,2,15),DATE(2017,11,15),0,100)
  TBILLPRICE(DATE(2008,3,31),DATE(2009,6,1),0.09)
  ACCRINT(39691,39508,39569,0.1,1000,2,0)
  AMORDEGRC(2400,39679,39813,300,1,0.15,2)
  CUMIPMT(0,360,125000,13,24,0)
  CUMIPMT(0.01,360,125000,24,13,0)
  CUMPRINC(0.01,360,125000,1,2,2)
  DB(1000,100,5,7)
  DDB(1000,100,5,6)
  SYD(1000,100,5,6)
  VDB(1000,100,5,0,6)
  EFFECT(0,2)
  NOMINAL(0.1,0)
  XIRR({1,2},{39448,39508})
  XNPV(0.09,{-1,2},{39508,39448})
  PDURATION(0,1,2)
  RRI(0,1,2)
  DOLLARDE(1,-1)
`));

testCases('financial functions, other errors', [
  ['DOLLARDE(1,0.5)', '#DIV/0!'],
  ['MIRR({1,2},0.1,0.1)', '#DIV/0!'],
  ['EFFECT("x",2)', '#VALUE!'],
  // The functions that came from the Analysis ToolPak don't take TRUE for 1.
  ['EFFECT(TRUE,2)', '#VALUE!'],
  ['FVSCHEDULE(1,{0.1,"x"})', '#VALUE!'],
  ['XNPV(0.09,{-1,2},{39448})', '#NUM!'],
  ['PRICE("x",DATE(2017,11,15),0.0575,0.065,100,2,0)', '#VALUE!'],
  ['YIELD(#N/A,DATE(2017,11,15),0.0575,95,100,2)', '#N/A'],
]);
