import { act, fireEvent, render } from '@testing-library/react';
import { useRef, useState } from 'react';
import { useGridCellFocus } from '../useGridCellFocus';

const ACTIVE_CELL = { rowIndex: 0, columnIndex: 0 };
const IGNORE_ACTIVE_CHANGE = () => {};

function VirtualRows({ registerTabStop }: { registerTabStop: (cell: HTMLElement | null) => void }) {
  const [visible, setVisible] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setVisible((value) => !value)}>Toggle rendered row</button>
      <table>
        <tbody>
          {visible && <tr><td ref={registerTabStop} tabIndex={0}>Active cell</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function Grid() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { registerTabStop, onFocus, onBlur } = useGridCellFocus({
    wrapperRef,
    activeCell: ACTIVE_CELL,
    setActiveCell: IGNORE_ACTIVE_CHANGE,
    editingCell: null,
    rowCount: 1,
    colCount: 1,
    colOffset: 0,
  });
  return (
    <div role="group" aria-label="Grid" ref={wrapperRef} tabIndex={-1} onFocus={onFocus} onBlur={onBlur}>
      <VirtualRows registerTabStop={registerTabStop} />
    </div>
  );
}

it('returns focus from the fallback to the active cell when the virtual rows update independently', async () => {
  const { getByRole, getByText, queryByText } = render(<Grid />);
  const wrapper = getByRole('group', { name: 'Grid' });
  const toggle = getByRole('button', { name: 'Toggle rendered row' });
  act(() => getByText('Active cell').focus());

  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(queryByText('Active cell')).toBeNull();
  expect(wrapper).toHaveFocus();
  expect(wrapper.tabIndex).toBe(0);

  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(getByText('Active cell')).toHaveFocus();
  expect(wrapper.tabIndex).toBe(-1);
});
