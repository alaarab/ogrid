import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/formula/index.ts', 'src/formula/assist.ts', 'src/formula/excel-functions.ts', 'src/numberFormat.ts'],
  format: ['esm'],
  outDir: 'dist/esm',
  splitting: true,
  treeshake: true,
  clean: false, // rimraf dist handles cleanup
  dts: false,   // tsc --emitDeclarationOnly handles types
  target: 'es2020',
  minify: true,
  outExtension: () => ({ js: '.js' }),
});
