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
    limit: '32.1 kB',
  },
  {
    name: 'core formula assist (lazy)',
    path: 'packages/core/dist/esm/formula/assist.js',
    limit: '5.4 kB',
  },
  {
    name: 'react',
    path: 'packages/react/dist/esm/index.js',
    limit: '155.7 kB',
    ignore: ['@alaarab/ogrid-core/formula/assist'],
  },
  {
    name: 'react-radix',
    path: 'packages/react-radix/dist/esm/index.js',
    limit: '189.5 kB',
    ignore: ['@alaarab/ogrid-core/formula/assist', './DataValidationDialog-*.js'],
  },
  {
    name: 'react-radix (PaginationControls only)',
    path: 'packages/react-radix/dist/esm/index.js',
    import: '{ PaginationControls }',
    limit: '73 kB',
  },
  {
    name: 'react-fluent',
    path: 'packages/react-fluent/dist/esm/index.js',
    limit: '229.2 kB',
    ignore: ['@alaarab/ogrid-core/formula/assist', './DataValidationDialog-*.js'],
  },
  {
    name: 'react-fluent (PaginationControls only)',
    path: 'packages/react-fluent/dist/esm/index.js',
    import: '{ PaginationControls }',
    limit: '125.5 kB',
  },
  {
    name: 'react-xlsx',
    path: 'packages/react-xlsx/dist/esm/index.js',
    limit: '512 kB',
    ignore: ['@alaarab/ogrid-core/formula/assist', './streamingReader.js', './DataValidationDialog-*.js'],
  },
  {
    name: 'react-xlsx streaming reader (lazy)',
    path: 'packages/react-xlsx/dist/esm/streamingReader.js',
    limit: '14 kB',
  },
  {
    name: 'react-xlsx-browser',
    path: 'packages/react-xlsx-browser/dist/ogrid-xlsx.js',
    limit: '514.5 kB',
    ignore: ['./DataValidationDialog-*.js'],
  },
  {
    name: 'react validation form (lazy)',
    path: 'packages/react/dist/esm/data-validation.js',
    limit: '6.7 kB',
  },
  {
    name: 'react-radix validation dialog (lazy)',
    path: 'packages/react-radix/dist/esm/DataValidationDialog-*.js',
    limit: '10 kB',
  },
  {
    name: 'react-fluent validation dialog (lazy)',
    path: 'packages/react-fluent/dist/esm/DataValidationDialog-*.js',
    limit: '56.4 kB',
  },
  {
    name: 'react-xlsx-browser validation dialog (lazy)',
    path: 'packages/react-xlsx-browser/dist/DataValidationDialog-*.js',
    limit: '9.7 kB',
  },
].map((entry) => ({ ...entry, modifyEsbuildConfig }));
