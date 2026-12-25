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
 *
 * The reference pages are checked too: a type printed under a heading with its
 * name has the members of the real type, the tables below it list them all, and
 * the prop tables list the props of their component.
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
const sampleCount = origins.size;

// ---- Reference pages ----

const KIT = '@alaarab/ogrid-react-radix';
/** Prop table (page, heading or null for every table with a Default column) -> the props it lists. */
const PROP_TABLES = [
  ['api/ogrid-props.mdx', null, 'import type { IOGridProps } from KIT;', 'IOGridProps<unknown>'],
  ['api/components-column-chooser.mdx', 'Props', 'import type { IColumnChooserProps } from KIT;', 'IColumnChooserProps'],
  ['api/components-pagination-controls.mdx', 'Props', 'import type { IPaginationControlsProps } from KIT;', 'IPaginationControlsProps'],
  ['api/components-status-bar.mdx', 'Props', 'import type { StatusBarProps } from KIT;', 'StatusBarProps'],
  ['api/components-column-header-filter.mdx', 'Props', 'import type { IColumnHeaderFilterProps } from KIT;', 'IColumnHeaderFilterProps'],
  ['api/components-sidebar.mdx', 'Props', 'import type { SideBarProps } from KIT;', 'SideBarProps'],
  // A table for custom layouts shows the props most of them need, not all.
  ['api/components-datagrid-table.mdx', 'Props', 'import type { IOGridDataGridProps } from KIT;', 'IOGridDataGridProps<unknown>', 'some'],
];
/** Names a printed type may use that OGrid doesn't export. */
const FROM_REACT = ['ComponentType', 'CSSProperties', 'ReactNode', 'RefObject'];
const HELPERS = `
type Known<T> = keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: 1 };
type Keys<T> = T extends unknown ? Known<T> : never;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Shape<T> = { [K in Known<T>]-?: object extends Pick<T, K> ? 'optional' : 'required' };
`;
/** Types from core that refer to core's `IColumnDef`, where the page shows the kit's. */
const CORE_COLUMNS = ['IColumnGroupDef', 'IOGridApi'];
/** Deprecated members that the pages leave out. */
const LEFT_OUT = { IColumnFilterDef: ['optionsSource', 'yearsCount'] };
const referenceProblems = [];

/** Backticked names in the first column of the tables between two lines, with their line. */
function tableNames(lines, from, to, header) {
  const names = [];
  for (let i = from; i < to; i++) {
    if (!/^\|\s*-/.test(lines[i + 1] ?? '') || (header && !header.test(lines[i]))) continue;
    for (i += 2; i < to && lines[i].startsWith('|'); i++) {
      const m = /^\|\s*`([\w-]+)`\s*\|/.exec(lines[i]);
      if (m) names.push({ name: m[1], line: i + 1 });
    }
  }
  return names;
}
/** Index of the line where the section of the heading at `at` ends. */
function sectionEnd(lines, at) {
  const level = /^#+/.exec(lines[at])[0].length;
  let fenced = false;
  for (let i = at + 1; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) fenced = !fenced;
    const m = !fenced && /^(#+) /.exec(lines[i]);
    if (m && m[1].length <= level) return i;
  }
  return lines.length;
}
/** Writes a module and maps the lines `rows` (generated line -> docs line) back to the page. */
function writeReference(file, code, rows, line) {
  const name = `r${origins.size}.tsx`;
  origins.set(name, { file, line, rows });
  writeFileSync(join(out, name), code);
}

for (const [page, heading, load, type, mode] of PROP_TABLES) {
  const file = `packages/docs/docs/${page}`;
  const lines = readFileSync(join(root, file), 'utf8').split('\n');
  const at = heading ? lines.findIndex((l) => l.replace(/^#+ /, '').startsWith(heading)) : 0;
  const names = tableNames(lines, at, heading ? sectionEnd(lines, at) : lines.length, /\| Default \|/);
  const code = [load.replace('KIT', `'${KIT}'`), ...HELPERS.trim().split('\n')];
  code.push(mode === 'some' ? `export const props: Partial<Record<Keys<${type}>, true>> = {` : `export const props: Record<Keys<${type}>, true> = {`);
  const rows = new Map();
  for (const { name, line } of names) {
    code.push(`  '${name}': true,`);
    rows.set(code.length, line);
  }
  code.push('};');
  writeReference(file, code.join('\n'), rows, at + 1);
}

let printed = 0;
for (const path of markdown(join(root, 'packages/docs/docs'))) {
  const file = relative(root, path);
  const lines = readFileSync(path, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const heading = /^#{2,4} (\w+)(?:&lt;|<|$| )/.exec(lines[i]);
    if (!heading) continue;
    const end = sectionEnd(lines, i);
    const declared = new RegExp(`^(?:export )?(interface|type) ${heading[1]}\\b(<[^<>{=]*>)?`);
    const at = lines.findIndex((l, n) => n > i && n < end && declared.test(l));
    if (at < 0) continue;
    const [, kind, params = ''] = declared.exec(lines[at]);
    let stop = at;
    while (!/^\s*```/.test(lines[stop + 1])) stop++;
    if (kind === 'interface') stop = lines.findIndex((l, n) => n > at && l === '}');
    const body = lines.slice(at, stop + 1);
    printed++;

    const own = new Set([heading[1], ...(params.match(/\w+/g) ?? []), 'Array', 'Record', 'Promise', 'Set', 'Map', 'AbortSignal', 'Partial', 'Error', 'React']);
    const text = body.join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/.*|'[^']*'/g, '');
    const used = [...new Set(text.match(/\b[A-Z]\w+/g) ?? [])].filter((n) => !own.has(n));
    const args = params ? `<${params.slice(1, -1).split(',').map(() => 'unknown').join(', ')}>` : '';
    const leftOut = LEFT_OUT[heading[1]];
    const real = leftOut ? `Omit<Real${args}, ${leftOut.map((n) => `'${n}'`).join(' | ')}>` : `Real${args}`;
    const code = [
      `import type { ${heading[1]} as Real${used.filter((n) => !FROM_REACT.includes(n)).map((n) => `, ${n}`).join('')} } from '${KIT}';`,
      `import type { ${used.filter((n) => FROM_REACT.includes(n)).join(', ')} } from 'react';`,
      ...HELPERS.trim().split('\n'),
    ];
    const rows = new Map();
    for (const [n, l] of body.entries()) {
      code.push(l);
      rows.set(code.length, at + n + 1);
    }
    const same = CORE_COLUMNS.includes(heading[1]) ? `Same<keyof ${heading[1]}${args}, keyof ${real}>` : `Same<${heading[1]}${args}, ${real}>`;
    code.push(`export const same: ${same} = true;`);
    if (kind === 'interface') {
      code.push(`export const members: Shape<${real}> = null as unknown as Shape<${heading[1]}${args}>;`);
      code.push(`export const extra: Record<Exclude<Known<${heading[1]}${args}>, Known<${real}>>, true> = {};`);
      // Members at the first level; the table must describe each.
      const members = body.flatMap((l) => /^ {2}(?:'([\w-]+)'|(\w+))\??[:(<]/.exec(l)?.slice(1).filter(Boolean) ?? []);
      const names = new Set(tableNames(lines, stop, end).map((n) => n.name));
      const missing = names.size > 0 ? members.filter((m) => !names.has(m)) : [];
      if (missing.length > 0) referenceProblems.push(`${file}:${i + 1} ${heading[1]}: no table row for ${missing.join(', ')}`);
    }
    writeReference(file, code.join('\n'), rows, at + 1);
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
const problems = new Set(referenceProblems);
/** Typecheck what is in the folder; returns the samples with problems. */
function check() {
  const run = spawnSync(join(root, 'node_modules/.bin/tsc'), ['-p', out, '--pretty', 'false'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const failed = new Set();
  for (const line of run.stdout.split('\n')) {
    const m = /([^/\\]+\.tsx)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line);
    if (!m) { if (/error TS/.test(line)) problems.add(line); continue; }
    const [, name, row, , code, message] = m;
    const at = origins.get(name);
    if (at.rows) {
      problems.add(`${at.file}:${at.rows.get(Number(row)) ?? at.line} TS${code} ${message}`);
      continue;
    }
    if (PLACEHOLDER.has(code)) continue;
    // A package the repo doesn't install (axios, an app's own '@/lib' file) is the reader's.
    if (code === '2307' && !message.includes('@alaarab/')) continue;
    problems.add(`${at.file}:${at.line + Number(row)} TS${code} ${message}`);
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
if (problems.size > 0) {
  console.error(`check-docs-samples: ${problems.size} problem(s) in ${sampleCount} samples and ${printed} printed types\n  ${[...problems].join('\n  ')}`);
  process.exit(1);
}
console.log(`check-docs-samples: ok (${sampleCount} samples, ${printed} printed types, ${PROP_TABLES.length} prop tables)`);
