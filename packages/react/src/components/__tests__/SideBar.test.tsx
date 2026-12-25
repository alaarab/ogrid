import * as React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { SideBar, type SideBarProps } from '../SideBar';
import type { IFilters, FilterValue } from '../../types';

function baseProps(overrides: Partial<SideBarProps> = {}): SideBarProps {
  return {
    activePanel: 'filters',
    onPanelChange: jest.fn(),
    panels: ['columns', 'filters'],
    position: 'right',
    columns: [],
    visibleColumns: new Set<string>(),
    onVisibilityChange: jest.fn(),
    onSetVisibleColumns: jest.fn(),
    filterableColumns: [
      { columnId: 'name', name: 'Name', filterField: 'name', filterType: 'text' },
      { columnId: 'owner', name: 'Owner', filterField: 'owner', filterType: 'people' },
      { columnId: 'qty', name: 'Qty', filterField: 'qty', filterType: 'number' },
      { columnId: 'due', name: 'Due', filterField: 'due', filterType: 'condition' },
    ],
    filters: {},
    onFilterChange: jest.fn(),
    filterOptions: {},
    ...overrides,
  };
}

describe('SideBar filters panel', () => {
  it('omits columns whose filter has no control in the panel', () => {
    render(<SideBar {...baseProps()} />);
    expect(screen.getByText('Name')).toBeInTheDocument();
    for (const name of ['Owner', 'Qty', 'Due']) expect(screen.queryByText(name)).not.toBeInTheDocument();
  });

  it('debounces text filter changes and commits a trimmed value', async () => {
    const onFilterChange = jest.fn();
    render(<SideBar {...baseProps({ onFilterChange })} />);
    const input = screen.getByLabelText('Filter Name');

    fireEvent.change(input, { target: { value: '  Alpha  ' } });
    fireEvent.change(input, { target: { value: '  Alpha B  ' } });
    expect(onFilterChange).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });

    expect(onFilterChange).toHaveBeenCalledTimes(1);
    expect(onFilterChange).toHaveBeenCalledWith('name', { type: 'text', value: 'Alpha B' });
  });

  it('does not activate a filter for whitespace-only input', async () => {
    const onFilterChange = jest.fn();
    render(<SideBar {...baseProps({ onFilterChange })} />);
    const input = screen.getByLabelText('Filter Name');

    fireEvent.change(input, { target: { value: '   ' } });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });

    expect(onFilterChange).not.toHaveBeenCalled();
  });

  it('keeps an externally cleared filter cleared and preserves a trailing space while typing', async () => {
    const onFilterChange = jest.fn();
    function Host(): React.ReactElement {
      const [filters, setFilters] = React.useState<IFilters>({});
      const handleChange = (key: string, value: FilterValue | undefined) => {
        onFilterChange(key, value);
        setFilters(value ? { [key]: value } : {});
      };
      return (
        <>
          <button type="button" onClick={() => setFilters({})}>Clear all</button>
          <SideBar {...baseProps({ filters, onFilterChange: handleChange })} />
        </>
      );
    }
    render(<Host />);
    const input = screen.getByLabelText('Filter Name') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'Alpha ' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(onFilterChange).toHaveBeenLastCalledWith('name', { type: 'text', value: 'Alpha' });
    expect(input.value).toBe('Alpha ');

    fireEvent.click(screen.getByText('Clear all'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(input.value).toBe('');
    expect(onFilterChange).toHaveBeenCalledTimes(1);
  });
});

describe('SideBar value lists', () => {
  it('draws many values as they are scrolled to, and keeps the match mode', () => {
    const onFilterChange = jest.fn();
    render(<SideBar {...baseProps({
      activePanel: 'filters', panels: ['columns', 'filters'], onFilterChange,
      filterableColumns: [{ columnId: 'c', name: 'City', filterField: 'c', filterType: 'multiSelect' }],
      filterOptions: { c: Array.from({ length: 5000 }, (_, i) => `v${i}`) },
      filters: { c: { type: 'multiSelect', value: ['v1', 'v4000'], mode: 'none' } },
    })} />);
    const group = screen.getByRole('group', { name: 'City options' });
    const boxes = () => group.querySelectorAll('input');
    expect(boxes()).toHaveLength(100);
    Object.defineProperties(group, { clientHeight: { value: 120 }, scrollHeight: { value: 2000 } });
    group.scrollTop = 500;
    fireEvent.scroll(group);
    expect(boxes()).toHaveLength(100);
    group.scrollTop = 1880;
    fireEvent.scroll(group);
    expect(boxes()).toHaveLength(200);
    fireEvent.click(screen.getByLabelText('v1'));
    expect(onFilterChange).toHaveBeenLastCalledWith('c', { type: 'multiSelect', value: ['v4000'], mode: 'none' });
  });
});
