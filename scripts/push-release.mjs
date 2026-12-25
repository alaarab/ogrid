#!/usr/bin/env node
/**
 * Record a published release in the repository: commit the version bump, tag it
 * and bring the bump to main. Runs in the publish workflow after npm has the
 * packages, on the commit they were built from.
 *
 * The tag goes first because nobody else pushes it. The bump commit is then
 * rebased, so commits that reached main during the release don't block it.
 * Running the script again after a failure continues from the pushed tag.
 *
 * Usage: node scripts/push-release.mjs 3.0.0
 */
import { execFileSync } from 'node:child_process';

const version = process.argv[2];
if (!version) {
  console.error('Usage: node scripts/push-release.mjs <version>');
  process.exit(1);
}
const tag = `v${version}`;
const subject = `chore: release ${tag}`;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const succeeds = (...args) => {
  try {
    git(...args);
    return true;
  } catch {
    return false;
  }
};
function fail(message) {
  console.error(`! ${message}`);
  process.exit(1);
}

const built = git('rev-parse', 'HEAD');

if (git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`)) {
  git('fetch', '--quiet', '--force', 'origin', `refs/tags/${tag}:refs/tags/${tag}`);
  const tagged = git('rev-parse', `${tag}^{commit}`);
  const [parent, taggedSubject] = git('log', '-1', '--format=%P%n%s', tagged).split('\n');
  if (tagged !== built && (parent !== built || taggedSubject !== subject)) {
    fail(`${tag} already exists at ${tagged}, which was not made from ${built}. A published tag is never moved.`);
  }
  console.log(`- ${tag} is already pushed, continuing from it`);
  git('checkout', '--quiet', '--force', '--detach', tagged);
} else {
  git('add', '--update');
  if (!succeeds('diff', '--cached', '--quiet')) git('commit', '--quiet', '--message', subject);
  git('tag', '--force', tag);
  git('push', '--quiet', 'origin', `refs/tags/${tag}`);
  console.log(`- pushed ${tag}`);
}

for (let attempt = 1; attempt <= 3; attempt++) {
  git('fetch', '--quiet', 'origin', 'main');
  if (!succeeds('rebase', '--quiet', 'FETCH_HEAD')) {
    succeeds('rebase', '--abort');
    fail(`${tag} is published and pushed, but its version bump conflicts with main. Merge the tag into main by hand (see RELEASING.md).`);
  }
  if (succeeds('push', '--quiet', 'origin', 'HEAD:refs/heads/main')) {
    console.log(`- main has the version bump of ${tag}`);
    process.exit(0);
  }
}
fail(`${tag} is published and pushed, but main kept moving. Run this job again.`);
