#!/usr/bin/env node
/**
 * Typecheck the code samples in the docs and package READMEs against the built
 * packages, so a renamed prop or export can't leave a sample that doesn't
 * compile. Build first.
 *
 * Every ts/tsx block that imports from an OGrid package is checked as its own
 * module. Names a sample leaves to the reader (`columns`, `data`, a row type)
 * and packages the repo doesn't install are allowed; wrong props, exports and
 * types are not. Put `// @docs-no-check` in a block to leave it out.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// Inside the docs package, so its dependencies resolve. Gitignored.
const out = join(root, 'packages/docs/.samples');

function* markdown(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* markdown(path);
    else if (/\.mdx?$/.test(entry.name)) yield path;
  }
}
const files = [
  ...markdown(join(root, 'packages/docs/docs')),
  join(root, 'README.md'),
  ...readdirSync(join(root, 'packages')).map((name) => join(root, 'packages', name, 'README.md')).filter((path) => existsSync(path)),
];

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'node_modules/@alaarab'), { recursive: true });
for (const name of readdirSync(join(root, 'packages'))) {
  const manifest = join(root, 'packages', name, 'package.json');
  if (existsSync(manifest)) symlinkSync(join(root, 'packages', name), join(out, 'node_modules', JSON.parse(readFileSync(manifest, 'utf8')).name), 'dir');
}
/** Sample file name -> where its first line sits in the docs. */
const origins = new Map();
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const fence = /^(\s*)```(tsx?|jsx?)\b/.exec(lines[i]);
    if (!fence) continue;
    const start = i + 1;
    let end = start;
    while (end < lines.length && !/^\s*```\s*$/.test(lines[end])) end++;
    const code = lines.slice(start, end).join('\n');
    i = end;
    if (!/from '@alaarab\/ogrid|from "@alaarab\/ogrid/.test(code) || code.includes('@docs-no-check')) continue;
    const name = `s${origins.size}.tsx`;
    origins.set(name, { file: relative(root, file), line: start });
    writeFileSync(join(out, name), `${code}\nexport {};\n`);
  }
}
writeFileSync(join(out, 'env.d.ts'), "declare module '*.css';\ndeclare module '*.scss';\n");
writeFileSync(join(out, 'tsconfig.json'), JSON.stringify({
  compilerOptions: {
    strict: true, noImplicitAny: false, noEmit: true, skipLibCheck: true, target: 'ES2022', lib: ['ES2023', 'DOM', 'DOM.Iterable'],
    module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', types: ['react', 'node'],
  },
  include: ['*.tsx', 'env.d.ts'],
}));

/**
 * 2304/2552: a name the sample leaves to the reader. 2503: the same for a namespace. 18004: `{ columns }`.
 * 18046: a row whose type comes from such a name. 1108: `return` in a sample that shows only a component's body.
 */
const PLACEHOLDER = new Set(['2304', '2552', '2503', '18004', '18046', '1108']);
const problems = [];
/** Typecheck what is in the folder; returns the samples with problems. */
function check() {
  const run = spawnSync(join(root, 'node_modules/.bin/tsc'), ['-p', out, '--pretty', 'false'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const failed = new Set();
  for (const line of run.stdout.split('\n')) {
    const m = /([^/\\]+\.tsx)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line);
    if (!m) { if (/error TS/.test(line)) problems.push(line); continue; }
    const [, name, row, , code, message] = m;
    if (PLACEHOLDER.has(code)) continue;
    // A package the repo doesn't install (axios, an app's own '@/lib' file) is the reader's.
    if (code === '2307' && !message.includes('@alaarab/')) continue;
    const at = origins.get(name);
    problems.push(`${at.file}:${at.line + Number(row)} TS${code} ${message}`);
    failed.add(name);
  }
  return failed;
}
// tsc reports syntax errors alone, so check types again without the samples that have them.
const broken = check();
if (broken.size > 0) {
  for (const name of broken) rmSync(join(out, name));
  check();
}
if (!process.argv.includes('--keep')) rmSync(out, { recursive: true, force: true });
if (problems.length > 0) {
  console.error(`check-docs-samples: ${problems.length} problem(s) in ${origins.size} samples\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-docs-samples: ok (${origins.size} samples)`);
