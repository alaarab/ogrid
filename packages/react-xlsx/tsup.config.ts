import { defineConfig } from 'tsup';

// React, the ogrid packages and fflate stay external. The workbook engine has
// its own entry, for use without React (`@alaarab/ogrid-react-xlsx/workbook`).
// @alaarab/ogrid-react-xlsx-browser is the self-contained bundle.
export default defineConfig({
  entry: { index: 'src/index.ts', workbook: 'src/workbook/index.ts' },
  format: ['esm'],
  outDir: 'dist/esm',
  // Images, charts and pivot tables, and streaming, load on demand.
  splitting: true,
  treeshake: true,
  clean: false,
  dts: false,
  target: 'es2020',
  minify: true,
  external: [
    '@alaarab/ogrid-react',
    '@alaarab/ogrid-core',
    '@alaarab/ogrid-core/formula', '@alaarab/ogrid-core/formula/engine', '@alaarab/ogrid-core/formula/assist', '@alaarab/ogrid-core/formula/excel-functions',
    '@alaarab/ogrid-react-radix',
    'react',
    'react-dom',
    'react/jsx-runtime',
  ],
  esbuildOptions(options) {
    options.jsx = 'automatic';
  },
  outExtension: () => ({ js: '.js' }),
});
