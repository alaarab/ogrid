import { hydrateRoot } from 'react-dom/client';
import { act } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { useInstanceId } from '../useInstanceId';

function Notes() {
  return <><i id={useInstanceId('note')} /><i id={useInstanceId('note')} /></>;
}

describe('useInstanceId', () => {
  it('gives each use its own id, the same on the server and in the browser', async () => {
    // Another grid rendered earlier on the server must not shift the ids.
    renderToString(<Notes />);
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Notes />);
    const ids = Array.from(container.children, (el) => el.id);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(/^note-\w+$/);
    const onRecoverableError = jest.fn();
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const root = await act(async () => hydrateRoot(container, <Notes />, { onRecoverableError }));
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(Array.from(container.children, (el) => el.id)).toEqual(ids);
    consoleError.mockRestore();
    act(() => root.unmount());
  });
});
