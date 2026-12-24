/** Lookups that skip most of a sheet have to find what a walk through all of it finds. */
import { describe, expect, test } from 'bun:test';
import { unzipSync } from 'fflate';
import { contains, encodeAddress, intersects, type Range } from '../address';
import { readXlsx, Workbook, writeXlsx } from '../index';
import { RangeIndex } from '../rangeIndex';

/** The same numbers every time. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

test('RangeIndex finds what a full search finds', () => {
  const next = numbers(7);
  const some = (): Range => {
    const [top, left] = [next(3000), next(8)];
    // Some reach far down.
    return { top, left, bottom: top + (next(6) ? next(90) : next(3000)), right: left + next(3) };
  };
  let ranges = Array.from({ length: 300 }, some);
  const index = new RangeIndex<Range>((range) => range, ranges);
  for (let round = 0; round < 600; round++) {
    const area = some();
    expect(new Set(index.crossing(area))).toEqual(new Set(ranges.filter((range) => intersects(range, area))));
    expect([...index.crossing(area)]).toHaveLength(ranges.filter((range) => intersects(range, area)).length);
    const found = index.at(area.top, area.left);
    if (found) expect(contains(found, area.top, area.left)).toBe(true);
    else expect(ranges.some((range) => contains(range, area.top, area.left))).toBe(false);
    if (next(2)) { ranges.push(area); index.add(area); continue; }
    const gone = ranges[next(ranges.length)] as Range;
    index.remove(gone);
    ranges = ranges.filter((range) => range !== gone);
  }
});

describe('validation rules', () => {
  test('set, replaced and taken off cell by cell and in blocks', () => {
    const next = numbers(11);
    const sheet = new Workbook().addWorksheet('Data');
    const expected = new Map<string, number>();
    const block = () => { const [top, left] = [1 + next(150), 1 + next(4)]; return { top, left, bottom: top + next(3) * next(40), right: left + next(2) }; };
    for (let round = 1; round <= 400; round++) {
      const { top, left, bottom, right } = block();
      const sqref = `${encodeAddress(top, left)}:${encodeAddress(bottom, right)}`;
      const remove = next(4) === 0;
      if (remove) sheet.dataValidations.remove(sqref);
      else sheet.dataValidations.add(sqref, { type: 'whole', operator: 'equal', formulae: [round] });
      for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) {
        if (remove) expected.delete(encodeAddress(row, col));
        else expected.set(encodeAddress(row, col), round);
      }
    }
    for (let row = 1; row <= 240; row++) for (let col = 1; col <= 6; col++) {
      const address = encodeAddress(row, col);
      expect(sheet.dataValidations.find(address)?.formulae?.[0], address).toBe(expected.get(address));
    }
    const listed = new Map<string, unknown>();
    for (const { sqref, rule } of sheet.dataValidations) for (const part of sqref.split(' ')) {
      const [from, to = from] = part.split(':') as [string, string?];
      for (let { row } = sheet.getCell(from); row <= sheet.getCell(to).row; row++) for (let { col } = sheet.getCell(from); col <= sheet.getCell(to).col; col++) {
        expect(listed.has(encodeAddress(row, col))).toBe(false);
        listed.set(encodeAddress(row, col), rule.formulae?.[0]);
      }
    }
    expect(listed).toEqual(expected);
  });

  test('a copy of the workbook keeps its own', () => {
    const workbook = new Workbook();
    workbook.addWorksheet('Data').dataValidations.add('A1:A9', { type: 'whole', operator: 'equal', formulae: [1] });
    const copy = workbook.clone();
    copy.getWorksheet('Data')?.dataValidations.remove('A3');
    expect(workbook.getWorksheet('Data')?.dataValidations.list().map(({ sqref }) => sqref)).toEqual(['A1:A9']);
    expect(copy.getWorksheet('Data')?.dataValidations.find('A3')).toBeUndefined();
  });
});

describe('merged blocks', () => {
  test('sheet size follows them', () => {
    const sheet = new Workbook().addWorksheet('Data');
    sheet.mergeCells('A1:B2');
    expect([sheet.rowCount, sheet.columnCount]).toEqual([2, 2]);
    sheet.mergeCells('C5:D300');
    expect([sheet.rowCount, sheet.columnCount]).toEqual([300, 4]);
    expect(() => sheet.mergeCells('D200:E201')).toThrow('already merged');
    sheet.unMergeCells('D7');
    expect(sheet.merges).toEqual(['A1:B2']);
    sheet.mergeCells('D200:E201');
    expect(sheet.getCell('E201').master.address).toBe('D200');
  });
});

describe('defined names', () => {
  const named = () => {
    const workbook = new Workbook();
    const [first, second] = [workbook.addWorksheet('First'), workbook.addWorksheet('Second')];
    const { definedNames } = workbook;
    definedNames.set('Choices', 'First!$A$1:$A$3', 'First');
    definedNames.set('Choices', 'Second!$A$1:$A$3', 'Second');
    definedNames.set('Sales', 'First!$B$1:$B$9');
    definedNames.set('Sales', '0.21', 'Second');
    return { first, second, definedNames };
  };

  test('a sheet knows its own first and none of the other sheets', () => {
    const { first, second, definedNames } = named();
    expect(definedNames.rangesOn(first)).toEqual({ Choices: 'First!$A$1:$A$3', Sales: 'First!$B$1:$B$9' });
    expect(definedNames.rangesOn(second)).toEqual({ Choices: 'Second!$A$1:$A$3' });
    expect(definedNames.getRanges('sales').ranges).toEqual(['First!$B$1:$B$9']);
    expect(definedNames.getRanges('choices', 'Second').ranges).toEqual(['Second!$A$1:$A$3']);
  });

  test('are found again after changes', () => {
    const { definedNames } = named();
    definedNames.set('CHOICES', 'First!$C$1', 'First');
    expect(definedNames.get('Choices', 'First')?.formula).toBe('First!$C$1');
    definedNames.delete('Choices', 'First');
    expect(definedNames.get('Choices', 'First')).toBeUndefined();
    definedNames.set('Choices', 'First!$D$1');
    expect(definedNames.get('choices')?.formula).toBe('First!$D$1');
    expect(definedNames.get('Choices', 'Second')?.formula).toBe('Second!$A$1:$A$3');
  });
});

test('many pictures each get a file of their own', () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Data');
  for (let i = 1; i <= 30; i++) sheet.addImage(workbook.addImage({ buffer: new Uint8Array([i]), extension: i % 3 ? 'png' : 'jpeg' }), { tl: { col: 1, row: i }, ext: { width: 9, height: 9 } });
  const files = Object.entries(unzipSync(writeXlsx(workbook))).filter(([name]) => name.startsWith('xl/media/'));
  expect(files.map(([, bytes]) => bytes[0]).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  const read = readXlsx(writeXlsx(workbook));
  expect(read.getWorksheet('Data')?.getImages().map(({ range }) => range.tl.row)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
});
