/** Days from Excel's usual first day to the one that old Mac files count from. */
const FROM_1904 = 1462;

let shift = 0;

/** What to add to the number of a date for the number it has in most files. */
export const dayShift = (): number => shift;

/** Set while a formula of a 1904 file is calculated. That happens in one go, so no other formula can come in between. */
export function countDaysFrom1904(isOn: boolean): void {
  shift = isOn ? FROM_1904 : 0;
}
