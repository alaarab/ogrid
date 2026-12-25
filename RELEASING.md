# Releasing ogrid to npm

All 9 `@alaarab/ogrid-*` packages are published together, in lockstep, at a
single shared version. Publishing runs entirely in GitHub Actions — you never
need an npm token on your own machine.

## One-time setup (already done)

- The publish workflow has `id-token: write` and `provenance=true`, so every
  package is published with a signed [npm provenance](https://docs.npmjs.com/generating-provenance-statements)
  attestation linking it back to this repo + commit.
- Authentication: the workflow supports npm
  [Trusted Publishing](https://docs.npmjs.com/trusted-publishers) (GitHub OIDC,
  no long-lived token) and falls back to the **`NPM_TOKEN`** repo secret
  (Settings → Secrets and variables → Actions) while it exists. npm write
  tokens expire, so prefer Trusted Publishing.

### Switching to Trusted Publishing (no token to rotate)

1. On npmjs.com, for **each** of the 9 packages (`@alaarab/ogrid-core`,
   `-inputs`, `-react`, `-react-radix`, `-react-fluent`, `-react-inputs`,
   `-react-xlsx`, `-react-xlsx-browser`, `-mcp`): Settings → Trusted publishing →
   GitHub Actions, owner `alaarab`, repository `ogrid`, workflow filename
   `publish.yml`, no environment.
2. Run "Publish Packages" once with the token still present. npm uses OIDC
   for every package that has a trusted publisher.
3. Delete the `NPM_TOKEN` secret (`gh secret delete NPM_TOKEN`). The workflow
   then publishes with OIDC only and logs "No NPM_TOKEN".
4. Optionally, on each package set "Require two-factor authentication and
   disallow tokens" so only the workflow can publish.

## Pre-publish checklist

Run the full verification set from the repository root:

```bash
bun run build
bun run test
bun run lint
bun run check:versions
bun run test:react-compat
bun run test:browser-bundle
bun run test:e2e:smoke
bun run test:e2e:docs
```

For the broader browser pass before a publish: `bun run test:e2e:matrix`.
The publish workflow only publishes a commit for which the **CI** workflow has
passed on `main`. CI runs all of the above, and also the Firefox tests, bundle
sizes, published types and docs code samples. `check:versions` checks internal dependencies in both manifests and the
Bun lockfile, including development and peer dependencies.
If `main` has no green CI run, start the `CI` workflow by hand on `main`.

Confirm all 11 workspace packages share one version:

```bash
grep '"version"' package.json packages/*/package.json | cut -d'"' -f4 | sort -u
```

Before publishing, make sure the `## [Unreleased]` section of `CHANGELOG.md`
describes the release (the publish workflow cuts it into a version heading
automatically), and update `README.md`/docs pages if public behavior changed.
Docs changes should be built before publishing so the MCP bundled docs stay
current.

## Publish whenever you want

1. Go to the repo on GitHub → **Actions** tab.
2. Select the **“Publish Packages”** workflow on the left.
3. Click **Run workflow**.
4. Enter the new **version** (e.g. `2.16.0`). Leave **Dry run** unchecked.
5. Click **Run workflow**.

That's it. The workflow will:

1. **verify** — check the version, the branch, and that CI passed for this commit.
2. **build** — bump every package to the version you entered (via
   `scripts/version-bump.mjs`), build, and run `npm pack --dry-run` on each
   package. This job installs the dependencies, so it has no publish rights.
3. **publish** — take the build output, publish all 9 packages with provenance
   (via `scripts/publish-all.mjs`), then commit the bump, push the tag `vX.Y.Z`
   and push the bump to `main` (via `scripts/push-release.mjs`). The bump also
   cuts the CHANGELOG `[Unreleased]` section into a version heading.

### Tips

- **Test first without publishing:** run it once with **Dry run** checked. It
  runs the build job only: it bumps the version inside the runner (nothing is
  committed or pushed), builds, and runs `npm pack --dry-run` on every package,
  so it validates exactly what would ship. A dry run doesn't wait for CI.
- **Dispatch from `main`.** The workflow refuses other branches and rejects any
  version that isn't plain semver (`2.18.0`, `3.0.0-beta.1`).
- **Prereleases** (`3.0.0-beta.1`) are published under the `next` dist-tag, so
  they never become `latest`.
- **Versioning:** follow semver — patch (`2.15.1`) for fixes, minor (`2.16.0`)
  for new features, major (`3.0.0`) for breaking changes.
- **Don't bump versions by hand** — the workflow does it for you and keeps all
  packages + their cross-dependencies in sync.
- **If a publish fails partway through:** open the failed run and choose
  **Re-run failed jobs**, which builds the same commit again. The publisher
  checks the registry first and skips packages already published at that
  version, so only the remainder is published. A stable release stops before
  publishing if any package already has a newer version at `latest`. A *new* run with the same version
  works only while `main` hasn't moved: if a package on the registry was built
  from another commit, the publisher stops before publishing anything, and you
  need a new version. Packages that depend on a
  failed one are held back in that run, so nothing goes live pinned to a
  missing version. If the registry can't be reached, nothing is published.
- **If the packages are published but the push fails:** commits that reach
  `main` during the release are fine, because the bump is rebased onto them. The
  tag is pushed first. **Re-run failed jobs** continues from that tag. If the
  bump conflicts with `main` (usually in `CHANGELOG.md`), a re-run fails again.
  Then finish by hand:

  ```bash
  git fetch origin --tags
  git switch -c release-vX.Y.Z origin/main
  git merge vX.Y.Z        # resolve the conflict, then commit
  ```

  Open a pull request from that branch. After the merge, start the **Deploy
  Docs** workflow if it hasn't run.
- The release commit is pushed with the workflow token, which doesn't trigger
  push workflows, so the publish job dispatches **CI** and **Deploy Docs** for
  it explicitly.

## Verify it worked

```bash
npm view @alaarab/ogrid-core version   # should show the version you published
```

Also confirm the `vX.Y.Z` tag exists on GitHub and the docs site still deploys.

Published packages: `@alaarab/ogrid-core`, `-inputs`, `-react`, `-react-radix`,
`-react-fluent`, `-react-inputs`, `-react-xlsx`, `-react-xlsx-browser`, `-mcp`.
