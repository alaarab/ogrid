#!/usr/bin/env node
// Static public-API check. Runs on source, no build required.
//
// 1. Kit parity: @alaarab/ogrid-react-radix and @alaarab/ogrid-react-fluent
//    export the same set of names, so a consumer can switch kits by changing
//    one import.
// 2. Hook types: every `useX` hook a kit re-exports from @alaarab/ogrid-react
//    comes with its `UseXParams` / `UseXResult` types when react exports them.
// 3. Prop types: every OGrid type that a kit's main types mention, directly or
//    through another type, is exported by the kit too, so users can name it.
// 4. Documented API: every name the docs site imports from an @alaarab/ogrid-*
//    package (in MDX code blocks or page imports) is actually exported by it.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PACKAGES = {
  '@alaarab/ogrid-core': 'packages/core/src/index.ts',
  '@alaarab/ogrid-inputs': 'packages/inputs/src/index.ts',
  '@alaarab/ogrid-react': 'packages/react/src/index.ts',
  '@alaarab/ogrid-react-radix': 'packages/react-radix/src/index.ts',
  '@alaarab/ogrid-react-fluent': 'packages/react-fluent/src/index.ts',
  '@alaarab/ogrid-react-inputs': 'packages/react-inputs/src/index.ts',
  '@alaarab/ogrid-react-xlsx': 'packages/react-xlsx/src/index.ts',
};
const KITS = ['@alaarab/ogrid-react-radix', '@alaarab/ogrid-react-fluent'];
/** The types users write code against; everything they mention has to be exported. */
const MAIN_TYPES = ['IOGridProps', 'IOGridApi', 'IColumnDef', 'IColumnGroupDef', 'IDataSource', 'ICellEditorProps', 'IColumnHeaderFilterProps', 'IPaginationControlsProps', 'IColumnChooserProps'];
/** Parts of `IOGridProps`, `IDataValidationRule` and `ASTNode`, which users name as a whole. */
const PARTS = [
  'IOGridClientProps', 'IOGridServerProps', 'IDataValidationProps',
  'IDataValidationRuleBase', 'IListDataValidationRule', 'IComparisonDataValidationRule', 'ICustomDataValidationRule',
  'SpillRefNode', 'ValueNode',
];
const TYPE_SOURCES = ['packages/core/src', 'packages/react/src'];
const DOCS_DIR = 'packages/docs/docs';
// Placeholder identifiers used in docs prose examples, not real API.
const DOCS_PLACEHOLDERS = new Set(['useX']);

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function resolveRelative(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`Cannot resolve "${spec}" from ${fromFile}`);
}

/** Names exported by a TypeScript module, following `export * from './x'` re-exports. */
function exportedNames(file, seen = new Set()) {
  if (seen.has(file)) return new Set();
  seen.add(file);
  const src = stripComments(readFileSync(file, 'utf8'));
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const entry = part.trim().replace(/^type\s+/, '');
      if (!entry) continue;
      const alias = entry.split(/\s+as\s+/).pop().trim();
      if (alias !== 'default') names.add(alias);
    }
  }
  for (const m of src.matchAll(/export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/export\s+\*\s+from\s+['"](\.[^'"]+)['"]/g)) {
    for (const n of exportedNames(resolveRelative(file, m[1]), seen)) names.add(n);
  }
  return names;
}

function* walk(dir, pattern) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full, pattern);
    else if (pattern.test(entry)) yield full;
  }
}

/**
 * Interfaces, types and classes of the library: name -> its declarations. An
 * exported one is stored under its name, a private one under `file name`.
 */
function typeDeclarations() {
  const found = new Map();
  for (const dir of TYPE_SOURCES) {
    for (const file of walk(join(root, dir), /(?<!\.(?:test|stories|d))\.tsx?$/)) {
      if (/__tests__|[/\\]testing[/\\]/.test(file)) continue;
      const src = stripComments(readFileSync(file, 'utf8')).replace(/'[^'\n]*'/g, "''");
      for (const m of src.matchAll(/^(export )?(?:declare )?(interface|type|(?:abstract )?class) (\w+)/gm)) {
        const key = m[1] ? m[3] : `${file} ${m[3]}`;
        // A class is one name to export; what its methods use is not followed.
        const text = m[2].endsWith('class') ? '' : declaration(src, m.index, m[2]);
        found.set(key, [...(found.get(key) ?? []), { file, text }]);
      }
    }
  }
  return found;
}
/** The text of the declaration at `start`: to the closing brace of an interface, or the `;` that ends a type. */
function declaration(src, start, kind) {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if ('{(['.includes(src[i])) depth++;
    else if ('})]'.includes(src[i])) depth--;
    else if (src[i] === ';' && depth === 0) return src.slice(start, i);
    if (kind === 'interface' && src[i] === '}' && depth === 0) return src.slice(start, i);
  }
  return src.slice(start);
}

const exportsByPackage = Object.fromEntries(
  Object.entries(PACKAGES).map(([name, file]) => [name, exportedNames(join(root, file))]),
);
const problems = [];

// 1. Kit parity.
const [radix, fluent] = KITS.map((k) => exportsByPackage[k]);
for (const name of radix) if (!fluent.has(name)) problems.push(`${KITS[1]} is missing "${name}" (exported by ${KITS[0]})`);
for (const name of fluent) if (!radix.has(name)) problems.push(`${KITS[0]} is missing "${name}" (exported by ${KITS[1]})`);

// 2. Hook Params/Result types travel with their hook.
const react = exportsByPackage['@alaarab/ogrid-react'];
for (const kit of KITS) {
  const kitExports = exportsByPackage[kit];
  for (const name of kitExports) {
    if (!/^use[A-Z]/.test(name) || !react.has(name)) continue;
    for (const suffix of ['Params', 'Result']) {
      const typeName = `Use${name.slice(3)}${suffix}`;
      if (react.has(typeName) && !kitExports.has(typeName)) {
        problems.push(`${kit} re-exports ${name} but not its ${typeName} type`);
      }
    }
  }
}

// 3. Types that the main types mention.
const declarations = typeDeclarations();
/** Declaration -> the type that mentions it. */
const mentioned = new Map(MAIN_TYPES.map((name) => [name, 'MAIN_TYPES']));
for (const key of mentioned.keys()) {
  if (!declarations.has(key)) problems.push(`check-public-exports: no declaration of ${key} in ${TYPE_SOURCES.join(' or ')}`);
  for (const { file, text } of declarations.get(key) ?? []) {
    for (const [name] of text.matchAll(/\b[A-Z]\w*/g)) {
      const other = declarations.has(`${file} ${name}`) ? `${file} ${name}` : name;
      if (declarations.has(other) && !mentioned.has(other)) mentioned.set(other, key.split(' ').pop());
    }
  }
}
for (const kit of KITS) {
  for (const [name, by] of mentioned) {
    if (name.includes(' ') || PARTS.includes(name)) continue;
    if (!exportsByPackage[kit].has(name)) problems.push(`${kit} is missing the type "${name}" (${by} mentions it)`);
  }
}

// 4. Docs import only real exports.
const importRe = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"](@alaarab\/ogrid-[a-z-]+)['"]/g;
for (const file of walk(join(root, DOCS_DIR), /\.mdx?$/)) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(importRe)) {
    const pkg = m[2];
    const available = exportsByPackage[pkg];
    if (!available) {
      problems.push(`${file}: imports from unknown package ${pkg}`);
      continue;
    }
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      if (!name || DOCS_PLACEHOLDERS.has(name)) continue;
      if (!available.has(name)) problems.push(`${file.slice(root.length + 1)}: "${name}" is not exported by ${pkg}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`check-public-exports: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
const summary = Object.entries(exportsByPackage).map(([n, s]) => `${n.replace('@alaarab/ogrid-', '')}=${s.size}`).join(', ');
console.log(`check-public-exports: ok (${summary})`);
