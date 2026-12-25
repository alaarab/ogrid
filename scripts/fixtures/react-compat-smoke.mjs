import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
// No CSS loader hook: Node resolves the kits' "node" export condition to an
// entry without the stylesheet import, the way Vite SSR / Vitest externals do.
registerHooks({
  // React 17 predates package exports; bundlers resolve its extensionless runtime.
  resolve(specifier, context, nextResolve) {
    return /\/node_modules\/(?:@radix-ui|@fluentui|@griffel)\//.test(context.parentURL ?? '')
      && (specifier === 'react/jsx-runtime' || specifier === 'react/jsx-dev-runtime')
      ? nextResolve(pathToFileURL(require.resolve(specifier)).href, context)
      : nextResolve(specifier, context);
  },
});
import { Window } from 'happy-dom';
const window = new Window();
// happy-dom rejects Animation.finished when Fluent's presence motion cancels an
// exit animation on unmount; browsers leave that rejection unobserved, Node would exit.
process.on('unhandledRejection', (reason) => {
  if (reason?.name === 'AbortError' && /animation/i.test(reason.message)) return;
  throw reason;
});
// Use the DOM environment's scheduler APIs; Node's MessageChannel leaves React 17 ports open.
// Event constructors too: Radix DismissableLayer/FocusScope dispatch CustomEvents, and happy-dom rejects Node's own Event classes.
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLButtonElement', 'Element', 'Node', 'NodeFilter', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'MessageChannel', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: typeof window[key] === 'function' && ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(key) ? window[key].bind(window) : window[key] });
}
const React = (await import('react')).default;
const ReactDOM = (await import('react-dom')).default;
const { renderToString } = createRequire(import.meta.url)('react-dom/server');
const { RatingEditor } = await import('@alaarab/ogrid-react-inputs');
const changes = [];
const props = {
  editable: true,
  onCellValueChanged: event => changes.push(event),
  data: [{ id: 'one', name: 'Compatibility row', rating: 3 }],
  columns: [
    { columnId: 'name', name: 'Name', editable: true },
    // Premium popover editor: exercises @alaarab/ogrid-react-inputs through each kit's portal.
    { columnId: 'rating', name: 'Rating', editable: true, cellEditor: RatingEditor },
  ],
  getRowId: row => row.id,
};
/** Wait for a condition (lazy chunks and effects take longer on a busy runner) and return its value. */
async function until(check, message, timeout = 10_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = check();
    if (value) return value;
    assert.ok(Date.now() < end, message);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
/** Let React flush the update a dispatched event caused, where nothing visible marks it. */
const settle = () => new Promise(resolve => setTimeout(resolve, 100));

for (const name of ['@alaarab/ogrid-react-radix', '@alaarab/ogrid-react-fluent']) {
  const { OGrid, FindReplacePanel } = await import(name);
  const component = React.createElement(OGrid, { ...props, defaultSortBy: '', showRowNumbers: true, rowDragging: true, rangeMove: true, cellDrop: true, findReplace: true });
  const panel = React.createElement(FindReplacePanel, { find: { isOpen: true, mode: 'replace' }, onClose() {}, focusRequest: 1 });
  assert.match(renderToString(panel), /aria-busy/, `${name}: a directly rendered lazy panel is server safe`);
  assert.match(renderToString(component), /Compatibility row/, `${name}: SSR must render data`);
  const container = document.createElement('div');
  document.body.append(container);
  container.innerHTML = renderToString(component);
  let root;
  if (React.version.startsWith('18.')) {
    root = (await import('react-dom/client')).hydrateRoot(container, component);
  } else ReactDOM.hydrate(component, container);
  await until(() => container.querySelector('[data-ogrid-row-drag-handle]'), `${name}: drag enhances after hydration`);
  assert.match(container.textContent, /Compatibility row/, `${name}: hydration must render data`);
  const region = container.querySelector('[role="region"]');
  region.querySelector('tbody [data-row-index]').dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }));
  region.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true }));
  // The next key goes where the focus is. React 17 has rendered by now, newer ones do in a microtask.
  if (!React.version.startsWith('17.')) await Promise.resolve();
  assert.ok(document.activeElement.closest('[data-ogrid-find-panel]'), `${name}: Replace takes the focus at once, while it loads`);
  document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'x', bubbles: true }));
  // `ok`, because a failing `equal` prints the element, with the page and window that it is in.
  assert.ok(!region.querySelector('tbody input'), `${name}: loading Replace protects the selected cell`);
  const findInput = await until(() => container.querySelector('[role="search"] input'), `${name}: lazy Find input mounts`);
  await until(() => document.activeElement === findInput, `${name}: lazy Find input receives focus`);
  findInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !container.querySelector('[role="search"]'), `${name}: Escape closes Find`);
  const cell = container.querySelector('td[data-column-id="name"]');
  assert.ok(cell, `${name}: editable cell exists`);
  const cellContent = cell.querySelector('[data-row-index][data-col-index]');
  assert.ok(cellContent, `${name}: interactive cell content exists`);
  cellContent.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }));
  cellContent.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  cellContent.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  const editor = await until(() => cell.querySelector('input'), `${name}: double click opens cell editor`);
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(editor, 'Edited row');
  editor.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle();
  editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => changes.at(-1)?.newValue === 'Edited row', `${name}: Enter commits edited value`);
  changes.length = 0;
  const ratingContent = container.querySelector('td[data-column-id="rating"] [data-row-index][data-col-index]');
  assert.ok(ratingContent, `${name}: rating cell content exists`);
  ratingContent.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }));
  ratingContent.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  ratingContent.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  const slider = await until(() => document.querySelector('[role="slider"]'), `${name}: double click opens the react-inputs popover editor`);
  slider.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await settle();
  slider.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => changes.at(-1)?.newValue === 4, `${name}: popover editor commits through onCellValueChanged`);
  changes.length = 0;
  if (root) ReactDOM.flushSync(() => root.unmount());
  else ReactDOM.unmountComponentAtNode(container);
  assert.equal(container.childElementCount, 0, `${name}: unmount removes grid`);
  container.remove();
  console.log(`${name} passed with React ${React.version}: public import, SSR, mount, inline editor, react-inputs popover editor and unmount`);
}

if (React.version.startsWith('18.')) {
  // Loading a workbook yields to the page through a MessageChannel, which happy-dom lacks.
  globalThis.MessageChannel = NodeMessageChannel;
  const { XlsxWorkbookGrid } = await import('@alaarab/ogrid-react-xlsx');
  const { Workbook, saveXlsx } = await import('@alaarab/ogrid-react-xlsx/workbook');
  const workbook = new Workbook();
  workbook.addWorksheet('Orders').addRow(['Compatibility cell', 2]);
  const blob = await saveXlsx(workbook);
  const container = document.createElement('div');
  document.body.append(container);
  const root = (await import('react-dom/client')).createRoot(container);
  let doc;
  root.render(React.createElement(XlsxWorkbookGrid, { blob, height: 300, editable: true, headerRow: 'none', onDocument: (loaded) => { doc = loaded; } }));
  await until(() => doc && /Compatibility cell/.test(container.textContent), 'react-xlsx: the workbook renders');
  await settle();
  const cellContent = [...container.querySelectorAll('td [data-row-index][data-col-index]')].find(node => node.textContent === 'Compatibility cell');
  assert.ok(cellContent, 'react-xlsx: the cell is interactive');
  cellContent.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }));
  cellContent.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  cellContent.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  const editor = await until(() => container.querySelector('td input'), 'react-xlsx: double click opens the editor');
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(editor, 'Edited cell');
  editor.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle();
  editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => doc.toWorkbook().getWorksheet('Orders').getCell('A1').value === 'Edited cell', 'react-xlsx: the edit reaches the workbook');
  ReactDOM.flushSync(() => root.unmount());
  container.remove();
  console.log(`@alaarab/ogrid-react-xlsx passed with React ${React.version}: load, edit and unmount`);
}
await window.happyDOM.close();
