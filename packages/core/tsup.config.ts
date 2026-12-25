import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/formula/index.ts', 'src/formula/engine.ts', 'src/formula/assist.ts', 'src/formula/excel-functions.ts', 'src/numberFormat.ts'],
  format: ['esm'],
  outDir: 'dist/esm',
  splitting: true,
  treeshake: true,
  clean: false, // rimraf dist handles cleanup
  dts: false,   // tsc --emitDeclarationOnly handles types
  target: 'es2020',
  // Everything `minify` does except whitespace, which would also strip the PURE
  // marks that let apps drop what they don't import.
  esbuildOptions(options) {
    options.minifySyntax = true;
    options.minifyIdentifiers = true;
  },
  outExtension: () => ({ js: '.js' }),
});
