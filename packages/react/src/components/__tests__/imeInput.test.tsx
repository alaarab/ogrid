import { render, screen, fireEvent } from '@testing-library/react';
import { FormulaBar } from '../FormulaBar';
import { NameBox } from '../NameBox';
import { QuickFilterBox } from '../QuickFilterBox';
import { SheetTabs } from '../SheetTabs';

/** The keydown browsers send when Enter or Escape goes to the IME candidate window. */
const ime = (key: string) => ({ key, keyCode: 229, isComposing: true });

describe('keys an IME is using', () => {
  it('do not commit or cancel the formula bar', () => {
    const onCommit = jest.fn();
    const onCancel = jest.fn();
    render(
      <FormulaBar cellRef="A1" formulaText="にほん" isEditing onInputChange={() => {}} onCommit={onCommit} onCancel={onCancel} startEditing={() => {}} />,
    );
    const input = screen.getByDisplayValue('にほん');
    fireEvent.keyDown(input, ime('Enter'));
    fireEvent.keyDown(input, ime('Escape'));
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('do not rename a sheet', () => {
    const onSheetRename = jest.fn();
    render(<SheetTabs sheets={[{ id: 's1', name: 'One' }]} activeSheet="s1" onSheetChange={() => {}} onSheetRename={onSheetRename} />);
    fireEvent.doubleClick(screen.getByRole('tab', { name: 'One' }));
    const input = screen.getByRole('textbox', { name: 'Sheet name' });
    fireEvent.change(input, { target: { value: 'にほん' } });
    fireEvent.keyDown(input, ime('Enter'));
    expect(onSheetRename).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSheetRename).toHaveBeenCalledTimes(1);
  });

  it('do not navigate from the name box', () => {
    const onNavigate = jest.fn(() => true);
    render(<NameBox cellRef="A1" onNavigate={onNavigate} />);
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'B2' } });
    fireEvent.keyDown(input, ime('Enter'));
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onNavigate).toHaveBeenCalledWith('B2');
  });

  it('do not clear the quick filter box', () => {
    const onChange = jest.fn();
    render(<QuickFilterBox value="abc" onChange={onChange} />);
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.keyDown(input, ime('Escape'));
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('abc');
  });
});
