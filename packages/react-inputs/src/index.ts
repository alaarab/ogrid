/**
 * @alaarab/ogrid-react-inputs  -  Premium cell editors for OGrid.
 *
 * This package provides optional, opt-in cell editor components.
 * Zero bundle impact when not installed.
 *
 * Available editors:
 * - DatePickerEditor  -  Calendar-based date picker
 * - TimePickerEditor  -  12-hour US time picker
 * - DateTimePickerEditor  -  Combined date + time picker
 * - RatingEditor  -  Star rating editor
 * - ColorPickerEditor  -  Color swatch grid + hex input
 * - SliderEditor  -  Range slider for numeric values
 * - TagsEditor  -  Multi-value tag/chip editor
 *
 * Usage:
 *   import { DatePickerEditor, TimePickerEditor, DateTimePickerEditor } from '@alaarab/ogrid-react-inputs';
 *
 *   const columns = [{
 *     columnId: 'dueDate',
 *     cellEditor: DatePickerEditor,
 *   }];
 */

// DatePicker
export { DatePickerEditor } from './DatePicker';
export type { CalendarDay } from './DatePicker';

// TimePicker
export { TimePickerEditor } from './TimePicker';
export type { TimePickerEditorParams, TimeValue, AmPm } from './TimePicker';

// DateTimePicker
export { DateTimePickerEditor } from './DateTimePicker';
export type { DateTimePickerEditorParams, DateTimeValue } from './DateTimePicker';

// Rating
export { RatingEditor } from './Rating';

// ColorPicker
export { ColorPickerEditor } from './ColorPicker';

// Slider
export { SliderEditor } from './Slider';

// Tags
export { TagsEditor } from './Tags';

// Re-export core types consumers commonly need alongside editors
export type { ICellEditorProps, CellEditorParams } from '@alaarab/ogrid-core';
