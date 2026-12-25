#!/usr/bin/env node
/**
 * Idempotent lockstep publisher for the ogrid monorepo.
 *
 * Publishes every public workspace package in dependency order. Before each
 * publish it checks the registry: a package already published at its current
 * version is skipped, so a half-failed run can be safely re-run with the same
 * version. A retry must build from the same commit as the packages already
 * published: if the registry's copy of this version came from another commit,
 * nothing is published and the script exits non-zero.
 *
 * If a package fails, packages that depend on it (dependencies or
 * peerDependencies, not devDependencies) are NOT published: they would go live
 * pinned to a version that doesn't exist on the registry. Unrelated packages
 * still get their attempt, and the script exits non-zero with a summary.
 *
 * The dist-tag defaults to `latest` for plain versions and `next` for
 * prereleases (e.g. 3.0.0-beta.1), so a prerelease never becomes `latest`.
 *
 * Usage:
 *   node scripts/publish-all.mjs                 # publish
 *   node scripts/publish-all.mjs --tag beta      # publish under an explicit dist-tag
 *   node scripts/publish-all.mjs --dry-run       # validate: `npm pack --dry-run` every package
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Dependency order: each package's internal deps appear before it.
const PACKAGES = [
  'packages/core',
  'packages/inputs',
  'packages/react',
  'packages/react-radix',
  'packages/react-fluent',
  'packages/react-inputs',
  'packages/react-xlsx',
  'packages/react-xlsx-browser',
  'packages/mcp',
];

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const tagIndex = args.indexOf('--tag');
const explicitTag = tagIndex >= 0 ? args[tagIndex + 1] : undefined;
if (tagIndex >= 0 && !explicitTag) {
  console.error('--tag needs a value');
  process.exit(1);
}

/**
 * The registry's record of a version (npm stores the commit it was published
 * from), or null when it isn't published. Any other npm error stops the run:
 * taking it for "not published" would skip the check for mixed commits.
 */
function registryRecord(name, version) {
  try {
    const out = execFileSync('npm', ['view', `${name}@${version}`, 'version', 'gitHead', '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (!out) return null;
    const parsed = JSON.parse(out);
    // With one matching field npm prints the bare value instead of an object.
    const record = typeof parsed === 'string' ? { version: parsed } : parsed;
    if (version !== 'latest' && record.version !== version) return null;
    return { version: record.version, commit: record.gitHead ?? null };
  } catch (error) {
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
    if (/\bE404\b/.test(output)) return null;
    console.error(`! Nothing published. Could not look up ${name}@${version} on the registry:\n${output || error.message}`);
    process.exit(1);
  }
}

/** Stable releases compare by major, minor and patch. A prerelease of the
 * same version is earlier than the stable one. No dependencies in this job. */
function newerThanStable(current, requested) {
  const parts = current.split(/[-+]/)[0].split('.').map(Number);
  const target = requested.split(/[-+]/)[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== target[i]) return parts[i] > target[i];
  }
  return false;
}

function tagFor(pkg) {
  return explicitTag ?? (pkg.version.includes('-') ? 'next' : 'latest');
}

/** Internal (@alaarab/ogrid-*) runtime dependencies of a package. */
function internalDeps(pkg) {
  const names = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies });
  return names.filter((n) => n.startsWith('@alaarab/ogrid-'));
}

const packages = PACKAGES.map((dir) => ({ dir, pkg: JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')) }));
const registry = new Map();

if (!dryRun) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const mismatched = [];
  const newer = [];
  for (const { pkg } of packages) {
    const record = registryRecord(pkg.name, pkg.version);
    registry.set(pkg.name, record);
    if (tagFor(pkg) === 'latest' && !pkg.version.includes('-')) {
      const latest = registryRecord(pkg.name, 'latest');
      if (latest && newerThanStable(latest.version, pkg.version)) newer.push(`${pkg.name}@${latest.version}`);
    }
    if (record && record.commit !== head) mismatched.push(`${pkg.name}@${pkg.version} (built from ${record.commit ?? 'an unknown commit'})`);
  }
  if (newer.length > 0) {
    console.error(`! Nothing published. A newer version is already tagged latest:\n  ${newer.join('\n  ')}`);
    process.exit(1);
  }
  if (mismatched.length > 0) {
    console.error(`! Nothing published. This run builds ${head}, but the registry already has:\n  ${mismatched.join('\n  ')}`);
    console.error('Publishing the rest would mix two commits in one version. Re-run the failed workflow run (it uses the same commit), or release a new version.');
    process.exit(1);
  }
}

const skipped = [];
const published = [];
const failed = [];
const blocked = [];
/** Package names that did not make it to the registry in this run. */
const unavailable = new Set();

for (const { dir, pkg } of packages) {
  const label = `${pkg.name}@${pkg.version}`;
  const tag = tagFor(pkg);

  if (dryRun) {
    // Validate what would be packed (files list, missing dist, etc.) even if
    // the version is already on the registry.
    try {
      execFileSync('npm', ['pack', '--dry-run'], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
      console.log(`- ${label} packs OK (would publish with tag "${tag}")`);
      published.push(label);
    } catch {
      console.error(`! ${label} npm pack --dry-run FAILED`);
      failed.push(label);
    }
    continue;
  }

  if (registry.get(pkg.name)) {
    console.log(`- ${label} already on registry, skipping`);
    skipped.push(label);
    continue;
  }

  const missing = internalDeps(pkg).filter((n) => unavailable.has(n));
  if (missing.length > 0) {
    console.error(`! ${label} NOT published: depends on ${missing.join(', ')}, which failed`);
    blocked.push(label);
    unavailable.add(pkg.name);
    continue;
  }

  try {
    console.log(`- publishing ${label} (tag "${tag}") ...`);
    execFileSync('npm', ['publish', '--access=public', '--tag', tag], { cwd: dir, stdio: 'inherit' });
    published.push(label);
  } catch {
    console.error(`! ${label} FAILED`);
    failed.push(label);
    unavailable.add(pkg.name);
  }
}

console.log(
  `\n${dryRun ? '[dry run] ' : ''}${dryRun ? 'validated' : 'published'}: ${published.length}, skipped: ${skipped.length}, failed: ${failed.length}, blocked: ${blocked.length}`,
);
if (failed.length > 0 || blocked.length > 0) {
  if (failed.length > 0) console.error(`Failed packages:\n  ${failed.join('\n  ')}`);
  if (blocked.length > 0) console.error(`Blocked by a failed dependency:\n  ${blocked.join('\n  ')}`);
  if (!dryRun) console.error('Re-run the failed workflow run to retry from the same commit; published packages are skipped.');
  process.exit(1);
}
