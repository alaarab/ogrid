// Budgets for what an app downloads, minified and brotli-compressed.
//
// `tsconfigRaw` stops esbuild from reading the packages' own tsconfig files:
// their `paths` point at workspace source for tests, so a bundle would hold
// core twice. Apps resolve the published `dist` files.
const modifyEsbuildConfig = (config) => ({ ...config, tsconfigRaw: '{}' });

export default [
  {
    name: 'core',
    path: 'packages/core/dist/esm/index.js',
    limit: '36.7 kB',
  },
  {
    name: 'core formula engine (lazy)',
    path: 'packages/core/dist/esm/formula/engine.js',
    limit: '38.4 kB',
  },
  {
    name: 'core formula assist (lazy)',
    path: 'packages/core/dist/esm/formula/assist.js',
    limit: '5.6 kB',
  },
  {
    name: 'core Excel functions (lazy)',
    path: 'packages/core/dist/esm/formula/excel-functions.js',
    limit: '33.3 kB',
  },
  {
    name: 'react',
    path: 'packages/react/dist/esm/index.js',
    limit: '150.95 kB',
    ignore: ['@alaarab/ogrid-core/formula/engine', '@alaarab/ogrid-core/formula/assist'],
  },
  {
    name: 'react-radix',
    path: 'packages/react-radix/dist/esm/index.js',
    limit: '184.9 kB',
    ignore: ['@alaarab/ogrid-core/formula/engine', '@alaarab/ogrid-core/formula/assist', './DataValidationDialog-*.js'],
  },
  {
    name: 'react-radix (PaginationControls only)',
    path: 'packages/react-radix/dist/esm/index.js',
    import: '{ PaginationControls }',
    limit: '23.2 kB',
  },
  {
    name: 'react-fluent',
    path: 'packages/react-fluent/dist/esm/index.js',
    limit: '224.85 kB',
    ignore: ['@alaarab/ogrid-core/formula/engine', '@alaarab/ogrid-core/formula/assist', './DataValidationDialog-*.js'],
  },
  {
    name: 'react-fluent (PaginationControls only)',
    path: 'packages/react-fluent/dist/esm/index.js',
    import: '{ PaginationControls }',
    limit: '32.9 kB',
  },
  {
    name: 'react-xlsx',
    path: 'packages/react-xlsx/dist/esm/index.js',
    limit: '361.7 kB',
    ignore: ['@alaarab/ogrid-core/formula/assist', '@alaarab/ogrid-core/formula/excel-functions', './DataValidationDialog-*.js'],
  },
  {
    name: 'react-xlsx workbook engine only',
    path: 'packages/react-xlsx/dist/esm/workbook.js',
    limit: '66.4 kB',
  },
  {
    name: 'react-xlsx-browser',
    path: 'packages/react-xlsx-browser/dist/ogrid-xlsx.js',
    limit: '359.5 kB',
    ignore: ['./DataValidationDialog-*.js', './excel-functions-*.js'],
  },
  {
    name: 'react validation form (lazy)',
    path: 'packages/react/dist/esm/data-validation.js',
    limit: '7.8 kB',
  },
  {
    name: 'react-radix validation dialog (lazy)',
    path: 'packages/react-radix/dist/esm/DataValidationDialog-*.js',
    limit: '10.9 kB',
  },
  {
    name: 'react-fluent validation dialog (lazy)',
    path: 'packages/react-fluent/dist/esm/DataValidationDialog-*.js',
    limit: '56.5 kB',
  },
  {
    name: 'react-xlsx-browser validation dialog (lazy)',
    path: 'packages/react-xlsx-browser/dist/DataValidationDialog-*.js',
    limit: '10.7 kB',
  },
].map((entry) => ({ ...entry, modifyEsbuildConfig }));
