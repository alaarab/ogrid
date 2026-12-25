import { beforeAll, afterAll, expect, mock, test } from 'bun:test';
import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { compile } from 'sass';

// Docusaurus supplies this browser-only boundary in the docs application.
mock.module('@docusaurus/BrowserOnly', () => ({ default: ({ children }: { children: () => React.ReactNode }) => children() }));
const { default: XlsxImportDemo } = await import('../components/demos/XlsxImportDemo');
const { default: DragAndDropDemo } = await import('../components/demos/DragAndDropDemo');
const { default: DataValidationDemo } = await import('../components/demos/DataValidationDemo');
const { default: FormulasDemo } = await import('../components/demos/FormulasDemo');
const { default: UndoRedoDemo } = await import('../components/demos/UndoRedoDemo');
const { default: MobileTouchDemo } = await import('../components/demos/MobileTouchDemo');
const { default: WrapTextDemo } = await import('../components/demos/WrapTextDemo');
const { default: ColumnTypesDemo } = await import('../components/demos/ColumnTypesDemo');
const { default: PremiumInputsDemo } = await import('../components/demos/PremiumInputsDemo');
const { default: UseGridFocusDemo } = await import('../components/demos/headless/UseGridFocusDemo');
const { default: VirtualScrollingDemo } = await import('../components/demos/VirtualScrollingDemo');
let stylesheet: HTMLStyleElement;
beforeAll(() => {
  stylesheet = document.createElement('style');
  stylesheet.textContent = compile(new URL('../css/custom.scss', import.meta.url).pathname).css;
  document.head.append(stylesheet);
  document.body.style.fontFamily = 'sans-serif';
});
afterAll(() => { stylesheet.remove(); document.body.style.fontFamily = ''; });

test('the formulas demo starts in sheet order and sorts Revenue by its computed total', async () => {
  const { container } = render(<FormulasDemo />);
  const revenues = () => Array.from(container.querySelectorAll('tbody td[data-column-id="revenue"]')).map(cell => cell.textContent);
  const profits = () => Array.from(container.querySelectorAll('tbody td[data-column-id="profit"]')).map(cell => cell.textContent);
  await waitFor(() => expect(revenues()).toEqual(['1200', '3400', '2100', '6700']));
  expect(profits()).toEqual(['400', '1900', '1200', '3500']);
  fireEvent.click(container.querySelector('th[data-column-id="revenue"] [data-header-label]')!);
  await waitFor(() => expect(revenues()).toEqual(['1200', '2100', '3400', '6700']));
  expect(container.querySelector('th[data-column-id="revenue"]')).toHaveAttribute('aria-sort', 'ascending');
});

test('the keyboard demo of the headless hooks keeps the active cell while its range changes', () => {
  const { container } = render(<UseGridFocusDemo />);
  const cell = (row: number, col: number) => container.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')[col]!;
  const press = (key: string, shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key, shiftKey });
  fireEvent.mouseDown(cell(1, 0));
  cell(1, 0).focus();
  // The browser moves focus to the pressed cell unless the demo prevents it.
  expect(fireEvent.mouseDown(cell(2, 1), { shiftKey: true })).toBe(false);
  expect(container.textContent).toContain('Active R2C1 · range R2C1:R3C2');
  press('ArrowDown', true);
  expect(container.textContent).toContain('Active R2C1 · range R2C1:R4C2');
  for (const [key, active] of [['Tab', 'R2C2'], ['Tab', 'R3C1'], ['Enter', 'R4C1'], ['Enter', 'R2C2']] as const) {
    press(key);
    expect(container.textContent).toContain(`Active ${active} · range R2C1:R4C2`);
  }
  expect(document.activeElement).toBe(cell(1, 1));
  press('ArrowDown');
  expect(container.textContent).toContain('Active R3C2');
  expect(container.textContent).not.toContain('range');
});

test('XLSX demo actions use the shared controls and still insert an order row', async () => {
  render(<XlsxImportDemo />);
  const insert = await screen.findByRole('button', { name: 'Insert order row' });
  await waitFor(() => expect(insert).not.toBeDisabled());
  expect(insert.closest('.live-demo__controls')).not.toBeNull();
  for (const button of insert.parentElement!.querySelectorAll('button')) expect(button.closest('.live-demo__controls')).not.toBeNull();
  const count = Number(screen.getByRole('grid').getAttribute('aria-rowcount'));
  fireEvent.click(insert);
  await waitFor(() => expect(Number(screen.getByRole('grid').getAttribute('aria-rowcount'))).toBe(count + 1));
});

test('drag instructions inherit the plain controls font and color', async () => {
  render(<DragAndDropDemo />);
  const instructions = await screen.findByText(/Drag the row handle to reorder/);
  const controls = instructions.closest('.live-demo__controls')!;
  expect(getComputedStyle(instructions).fontFamily).toBe(getComputedStyle(controls).fontFamily);
  expect(getComputedStyle(instructions).color).toBe(getComputedStyle(controls).color);
});

test('validation demo controls use the shared styling and toggle invalid circles', async () => {
  const { container } = render(<DataValidationDemo />);
  const checkbox = await screen.findByRole('checkbox', { name: 'Circle invalid data' });
  expect(!!checkbox.closest('.live-demo__controls')).toBe(true);
  expect(container.querySelectorAll('[data-validation-invalid]').length).toBeGreaterThan(0);
  fireEvent.click(checkbox);
  expect(container.querySelectorAll('[data-validation-invalid]').length).toBe(0);
});

const cellAt = (container: HTMLElement, columnId: string, row = 0) =>
  container.querySelectorAll<HTMLElement>(`tbody td[data-column-id="${columnId}"]`)[row];
/** The part of a cell that holds its content and its handlers. */
const contentOf = (cell: HTMLElement) => cell.querySelector<HTMLElement>('[data-row-index]') ?? cell;

test.each([
  ['the undo demo', UndoRedoDemo, 'name'],
  ['the touch demo', MobileTouchDemo, 'name'],
  ['the wrap text demo', WrapTextDemo, 'title'],
  ['the column types demo', ColumnTypesDemo, 'product'],
])('%s keeps an edit', async (_, Demo, columnId) => {
  const { container } = render(<Demo />);
  await waitFor(() => expect(cellAt(container, columnId)).toBeDefined());
  fireEvent.doubleClick(contentOf(cellAt(container, columnId)));
  const editor = await waitFor(() => {
    const input = cellAt(container, columnId).querySelector<HTMLInputElement>('input, textarea');
    if (!input) throw new Error('no editor');
    return input;
  });
  fireEvent.change(editor, { target: { value: 'Edited' } });
  fireEvent.keyDown(editor, { key: 'Enter' });
  await waitFor(() => expect(cellAt(container, columnId).textContent).toBe('Edited'));
});

test('the premium inputs demo opens its editors and keeps the choice', async () => {
  const { container } = render(<PremiumInputsDemo />);
  await waitFor(() => expect(cellAt(container, 'rating').textContent).toBe('2'));
  fireEvent.doubleClick(contentOf(cellAt(container, 'rating')));
  fireEvent.click((await screen.findByRole('slider', { name: 'Rating' })).children[3]);
  await waitFor(() => expect(cellAt(container, 'rating').textContent).toBe('4'));
});

test('the column types demo has a filter for each column', async () => {
  const { container } = render(<ColumnTypesDemo />);
  await waitFor(() => expect(container.querySelectorAll('thead button[aria-label^="Filter "]')).toHaveLength(4));
});

test('one undo in the undo demo brings back every deleted cell', async () => {
  const { container } = render(<UndoRedoDemo />);
  await waitFor(() => expect(cellAt(container, 'name')).toBeDefined());
  const names = () => [0, 1, 2].map((row) => cellAt(container, 'name', row).textContent);
  const before = names();
  const grid = screen.getByRole('region');
  fireEvent.pointerDown(contentOf(cellAt(container, 'name')));
  fireEvent.pointerDown(contentOf(cellAt(container, 'name', 2)), { shiftKey: true });
  await waitFor(() => expect(container.querySelectorAll('td[aria-selected="true"]')).toHaveLength(3));
  fireEvent.keyDown(grid, { key: 'Delete' });
  await waitFor(() => expect(names()).toEqual(['', '', '']));
  fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
  await waitFor(() => expect(names()).toEqual(before));
});

test('the virtual scrolling demo scrolls all rows without pages', async () => {
  render(<VirtualScrollingDemo />);
  const grid = await screen.findByRole('grid');
  expect(grid.getAttribute('aria-rowcount')).toBe('10001');
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(grid.querySelectorAll('tbody tr').length).toBeLessThan(200);
});
