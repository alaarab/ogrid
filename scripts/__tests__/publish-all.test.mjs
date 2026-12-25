import { afterEach, expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const version = JSON.parse(readFileSync(join(root, 'packages/core/package.json'), 'utf8')).version;
const dirs = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** Run the publisher with a stand-in npm: `registry` maps package names to the commit they were published from. */
function publish(registry, latest = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ogrid-publish-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}');
  const log = join(dir, 'published.log');
  writeFileSync(join(dir, 'npm'), `#!/usr/bin/env node
const fs = require('node:fs');
const registry = ${JSON.stringify(registry)};
const [command, spec] = process.argv.slice(2);
if (command === 'view') {
  const name = spec.slice(0, spec.lastIndexOf('@'));
  const latest = ${JSON.stringify(latest)};
  if (spec.endsWith('@latest') && name in latest) {
    console.log(JSON.stringify(latest[name]));
    process.exit(0);
  }
  if (!(name in registry)) {
    console.error('npm error code E404');
    process.exit(1);
  }
  if (registry[name] === 'offline') {
    console.error('npm error code ECONNREFUSED');
    process.exit(1);
  }
  console.log(JSON.stringify(registry[name] ? { version: ${JSON.stringify(version)}, gitHead: registry[name] } : ${JSON.stringify(version)}));
} else if (command === 'publish') {
  fs.appendFileSync(${JSON.stringify(log)}, JSON.parse(fs.readFileSync('package.json', 'utf8')).name + '\\n');
} else process.exit(1);
`);
  chmodSync(join(dir, 'npm'), 0o755);
  const run = spawnSync('node', ['scripts/publish-all.mjs'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
  });
  const published = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { status: run.status, output: run.stdout + run.stderr, published };
}

test('publishes every package of a new version', () => {
  const { status, published } = publish({});
  expect(status).toBe(0);
  expect(published).toHaveLength(9);
});

test('a partial retry after a newer stable release publishes nothing', () => {
  const newer = `${Number(version.split('.')[0]) + 10}.0.0`;
  const { status, published, output } = publish({ '@alaarab/ogrid-core': head }, { '@alaarab/ogrid-mcp': newer });
  expect(status).toBe(1);
  expect(published).toEqual([]);
  expect(output).toContain(`@alaarab/ogrid-mcp@${newer}`);
  expect(output).toContain('latest');
});

test('a retry from the same commit publishes only what is missing', () => {
  const { status, published } = publish({ '@alaarab/ogrid-core': head, '@alaarab/ogrid-react': head });
  expect(status).toBe(0);
  expect(published).toHaveLength(7);
  expect(published).not.toContain('@alaarab/ogrid-core');
});

test.each([['another commit', '79984c2d074aefef7bb37999b6955b69e987c219'], ['an unknown commit', null]])(
  'publishes nothing when a package was built from %s', (_, commit) => {
    const { status, output, published } = publish({ '@alaarab/ogrid-core': commit });
    expect(status).toBe(1);
    expect(published).toEqual([]);
    expect(output).toContain(`@alaarab/ogrid-core@${version}`);
    expect(output).toContain('Nothing published');
  });

test('publishes nothing when the registry cannot be asked', () => {
  const { status, output, published } = publish({ '@alaarab/ogrid-react': 'offline' });
  expect(status).toBe(1);
  expect(published).toEqual([]);
  expect(output).toContain('ECONNREFUSED');
});
