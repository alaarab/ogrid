import { afterEach, beforeEach, expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('../push-release.mjs', import.meta.url));
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
let dir;
let origin;
let other;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const onMain = (file) => git(origin, 'show', `main:${file}`);

/** A commit on main by someone else. */
function pushToMain(file, content) {
  git(other, 'pull', '--quiet', '--rebase', 'origin', 'main');
  writeFileSync(join(other, file), content);
  git(other, 'add', '.');
  git(other, 'commit', '--quiet', '-m', `change ${file}`);
  git(other, 'push', '--quiet', 'origin', 'HEAD:main');
}

/** What the workflow does: check out one commit, without history, and bump the version. */
function checkout(name, commit) {
  const cwd = join(dir, name);
  git(dir, 'init', '--quiet', cwd);
  git(cwd, 'remote', 'add', 'origin', pathToFileURL(origin).href);
  git(cwd, 'fetch', '--quiet', '--depth=1', 'origin', commit);
  git(cwd, 'checkout', '--quiet', '--detach', 'FETCH_HEAD');
  writeFileSync(join(cwd, 'version.txt'), '3.0.0\n');
  writeFileSync(join(cwd, 'untracked.txt'), 'build output\n');
  return cwd;
}
const release = (cwd) => {
  const run = spawnSync('node', [script, '3.0.0'], { cwd, env, encoding: 'utf8' });
  return { status: run.status, output: run.stdout + run.stderr };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ogrid-release-'));
  origin = join(dir, 'origin.git');
  other = join(dir, 'other');
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  git(dir, 'init', '--quiet', '--initial-branch=main', other);
  git(other, 'remote', 'add', 'origin', origin);
  writeFileSync(join(other, 'version.txt'), '2.0.0\n');
  git(other, 'add', '.');
  git(other, 'commit', '--quiet', '-m', 'start');
  git(other, 'push', '--quiet', 'origin', 'HEAD:main');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('commits the bump, tags it and pushes both', () => {
  const start = git(origin, 'rev-parse', 'main');
  expect(release(checkout('run', start)).status).toBe(0);
  expect(onMain('version.txt')).toBe('3.0.0');
  expect(git(origin, 'rev-parse', 'v3.0.0')).toBe(git(origin, 'rev-parse', 'main'));
  expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('chore: release v3.0.0');
  expect(git(origin, 'ls-tree', '--name-only', 'main')).toBe('version.txt');
});

test('keeps commits that reached main during the release', () => {
  const start = git(origin, 'rev-parse', 'main');
  const run = checkout('run', start);
  pushToMain('other.txt', 'new\n');
  expect(release(run).status).toBe(0);
  expect(onMain('version.txt')).toBe('3.0.0');
  expect(onMain('other.txt')).toBe('new');
  expect(git(origin, 'rev-parse', 'v3.0.0^')).toBe(start);
});

test('a second run continues from the pushed tag', () => {
  const start = git(origin, 'rev-parse', 'main');
  expect(release(checkout('first', start)).status).toBe(0);
  const tagged = git(origin, 'rev-parse', 'v3.0.0');
  pushToMain('other.txt', 'new\n');
  const main = git(origin, 'rev-parse', 'main');
  expect(release(checkout('second', start)).status).toBe(0);
  expect(git(origin, 'rev-parse', 'v3.0.0')).toBe(tagged);
  expect(git(origin, 'rev-parse', 'main')).toBe(main);
});

test('a conflict with main keeps the tag and says what to do', () => {
  const start = git(origin, 'rev-parse', 'main');
  const run = checkout('run', start);
  pushToMain('version.txt', '2.0.1\n');
  const { status, output } = release(run);
  expect(status).toBe(1);
  expect(output).toContain('RELEASING.md');
  expect(git(origin, 'show', 'v3.0.0:version.txt')).toBe('3.0.0');
  expect(onMain('version.txt')).toBe('2.0.1');
});

test('never moves a tag that was made from another commit', () => {
  const start = git(origin, 'rev-parse', 'main');
  pushToMain('other.txt', 'new\n');
  git(origin, 'tag', 'v3.0.0', 'main');
  const tagged = git(origin, 'rev-parse', 'v3.0.0');
  const { status, output } = release(checkout('run', start));
  expect(status).toBe(1);
  expect(output).toContain('never moved');
  expect(git(origin, 'rev-parse', 'v3.0.0')).toBe(tagged);
  expect(onMain('version.txt')).toBe('2.0.0');
});
