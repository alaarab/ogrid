import { describe, expect, test } from 'bun:test';
import { textToType, typeInto } from '../typedCells';
import { readCsv } from '../workbook';
import { formatWithNumFmt } from '@alaarab/ogrid-core/number-format';

const at = (iso: string) => new Date(`${iso}Z`);

describe('typing into a cell', () => {
  test.each<[string, unknown, string | undefined]>([
    ['5', 5, undefined], [' -1.5e3 ', -1500, '0.00E+00'], ['007', 7, undefined],
    ['1,234', 1234, '#,##0'], ['1,234.5', 1234.5, '#,##0.00'], ['(5)', -5, undefined], ['(1,250.00)', -1250, '#,##0.00'],
    ['15%', 0.15, '0%'], ['12.34567%', 0.1234567, '0.00%'], ['-5%', -0.05, '0%'],
    ['$5', 5, '"$"#,##0'], ['-$1,200.50', -1200.5, '"$"#,##0.00'], ['$-3', -3, '"$"#,##0'], ['5 €', 5, '#,##0 "€"'],
    ['1 1/2', 1.5, '# ?/?'], ['-2 3/16', -2.1875, '# ??/??'],
    ['TRUE', true, undefined], ['false', false, undefined],
    ['9:30', at('1899-12-31T09:30:00'), 'h:mm'], ['9:30:15 PM', at('1899-12-31T21:30:15'), 'h:mm:ss AM/PM'], ['25:30', at('1900-01-01T01:30:00'), '[h]:mm:ss'],
    ['3/4/2024', at('2024-03-04T00:00:00'), 'mm-dd-yy'], ['3-4-24', at('2024-03-04T00:00:00'), 'mm-dd-yy'], ['3/4/2024 14:30', at('2024-03-04T14:30:00'), 'm/d/yy h:mm'],
    ['2024-03-04', at('2024-03-04T00:00:00'), 'yyyy-mm-dd'], ['2024.3.4', at('2024-03-04T00:00:00'), 'yyyy-mm-dd'],
    ['2024-03-04T14:30:05Z', at('2024-03-04T14:30:05'), 'yyyy-mm-dd hh:mm:ss'],
    ['15-Mar-24', at('2024-03-15T00:00:00'), 'd-mmm-yy'], ['March 15, 2024', at('2024-03-15T00:00:00'), 'd-mmm-yy'], ['Mar-2024', at('2024-03-01T00:00:00'), 'mmm-yy'],
  ])('%p', (text, value, numFmt) => {
    expect(typeInto(text, undefined, 'mdy')).toEqual({ value, ...(numFmt ? { numFmt } : {}) } as never);
    // The format shows it as something that reads as the same value again.
    const shown = numFmt && formatWithNumFmt(value, numFmt)?.text;
    if (shown && !/^0\.00%|E|^mmm-yy/.test(numFmt)) expect(typeInto(shown, undefined, 'mdy').value).toEqual(value as never);
  });

  test('what is only text', () => {
    for (const text of ['n/a', '1,23', '$', '5 $ 5', '--5', '(-5)', '1/2', '13/45/2024', '2024-02-30', '1.2.3', '5%%', '$5%', '24:61', '12e999', 'Total 5', '1 1/0', '#N/A', 'x'.repeat(100)])
      expect(typeInto(text, undefined, 'mdy')).toEqual({ value: text });
    expect(typeInto('  spaces  ', undefined, 'mdy').value).toBe('  spaces  ');
    expect(typeInto("'007", undefined, 'mdy')).toEqual({ value: '007' });
    for (const text of ["'=1+1", "''=1+1"]) for (const numFmt of [undefined, '@']) {
      expect(typeInto(` ${text}`, numFmt, 'mdy')).toEqual({ value: text });
      expect(textToType(text, numFmt, 'mdy')).toBe(text);
    }
  });

  test('a cell keeps the number format it has', () => {
    expect(typeInto('$5', '0.00', 'mdy')).toEqual({ value: 5 });
    expect(typeInto('3/4/2024', 'yyyy-mm-dd', 'dmy')).toEqual({ value: at('2024-04-03T00:00:00') });
    for (const text of ['007', '5%', "'x", 'TRUE']) expect(typeInto(text, '@', 'mdy')).toEqual({ value: text });
  });

  test('numbers in a cell that shows percentages', () => {
    const typed = (text: string) => typeInto(text, '0.0%', 'mdy').value;
    expect(['5', '12.5', '-20', '1', '0.5', '0', '5%', '0.5%'].map(typed)).toEqual([0.05, 0.125, -0.2, 0.01, 0.5, 0, 0.05, 0.005]);
    expect(typeInto('5', '0 "% of all"', 'mdy').value).toBe(5);
  });

  test('the text to edit gives the same value back', () => {
    const cells: [unknown, string | undefined, string][] = [
      [0.05, '0.0%', '5%'], [0.0123, '0%', '1.23%'], [1 / 8, undefined, '0.125'], [1e21, undefined, '1e+21'], [true, undefined, 'TRUE'],
      ['007', undefined, "'007"], ['007', '@', '007'], ['TRUE', undefined, "'TRUE"], ["'quoted'", undefined, "''quoted'"], ['3/4/2024', undefined, "'3/4/2024"], ['plain', undefined, 'plain'],
      [at('2024-03-04T00:00:00'), 'mm-dd-yy', '2024-03-04'], [at('1899-12-31T09:30:00'), 'h:mm', '09:30'], ['', undefined, ''],
    ];
    for (const [value, numFmt, text] of cells) {
      expect(textToType(value, numFmt, 'mdy')).toBe(text);
      expect(typeInto(text, numFmt, 'mdy').value).toEqual(value as never);
    }
    expect(textToType('=A1', undefined, 'mdy')).toBe('=A1');
  });
});

describe('the same in CSV', () => {
  const read = (field: string, options?: Parameters<typeof readCsv>[1]) => {
    const cell = readCsv(`"${field}",x`, options).worksheets[0]?.getCell('A1');
    return [cell?.value, cell?.numFmt];
  };
  test('with their number formats', () => {
    expect(['50%', '$12.50', '1,234.5', '(5)', '12:30', '15-Mar-24'].map((text) => read(text))).toEqual([
      [0.5, '0%'], [12.5, '"$"#,##0.00'], [1234.5, '#,##0.00'], [-5, undefined], [at('1899-12-31T12:30:00'), 'h:mm'], [at('2024-03-15T00:00:00'), 'd-mmm-yy'],
    ]);
  });
  test('what is no value for sure stays text', () => {
    for (const text of ['3/15/2024', 'MAR-10', "'007", '00123']) expect(read(text)[0]).toBe(text);
    // Where semicolons separate the fields, a comma is a decimal point.
    expect(readCsv('1,234;2\n3,5;4').worksheets[0]?.getCell('A1').value).toBe('1,234');
  });
});
