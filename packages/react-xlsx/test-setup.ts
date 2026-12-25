// Loaded before the tests, after the root's bun-test.setup.ts.
//
// happy-dom has no layout, and without a height the grid draws no rows of a
// sheet that scrolls. An editable sheet always does: blank rows follow the data.
const SIZES = { clientHeight: 400, offsetHeight: 400, offsetWidth: 800 };
for (const [key, value] of Object.entries(SIZES)) {
  Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
}

export {};
