# First Public npm Release of `@niway/admin-kit`

> **Proposed release runbook & prep spec, awaiting owner approval.** Design only; no code changes in this PR.
> Path: `docs/specs/2026-12-20-first-npm-release.md` · Date: 2026-12-20 ·
> Builds on: `docs/specs/NIW2-305-ak-11-release-hardening.md` (AK-11), `docs/features/licensing-and-distribution.md` (AK-19, migrated) ·
> Related ADRs: `0201`, `0202`, `0203`, `0402`

## One-minute block

### Summary

`@niway/admin-kit` (currently `0.0.0`, Apache-2.0) has never been published to npm: there are zero git tags, zero GitHub Releases, and `npm view @niway/admin-kit` returns `404`. Installing from git fails for consumers because `dist/` and `packages/admin-kit/LICENSE` are build outputs (`tsdown.config.ts:45`), and `npm pack` leaves Bun `"catalog:"` specifiers unresolved (`packages/admin-kit/package.json:66, 94-96`).

Most of the packaging and public-npm workflow scaffolding is already merged on `main`, **but six concrete blockers prevent cutting the first release today (observed 2026-12-20)**:

1. The GitHub repository `niway-dev/admin-kit` is still **private** (`npm publish --provenance` requires a public repo, and GitHub Free withholds environment secrets/rulesets on private repos).
2. `scripts/workflows.test.ts` is **red on `main`** (`08158d0`) because RelayRunner (`uses: relayrunner/actions/.github/workflows/relay.yml@v1`) is not SHA-pinned — causing `release.yml`'s `verify` job (`bun run verify`) to fail unconditionally.
3. The `niway-dev` org has an active **GitHub Actions billing failure** that blocks all `ubuntu-latest` jobs (`release-please.yml` and `release.yml`) before a single step runs.
4. `release-please.yml` still points at the unconfigured `environment: production` and non-existent `RELEASE_PLEASE_TOKEN`; NIW2-305's GitHub App token, `RELEASE_ACTOR` gate, `record` job, single Bun pin, and `bump-minor-pre-major` guard are not merged yet.
5. The npm `@niway` scope, GitHub `release` environment, and bootstrap `NPM_TOKEN` (to be replaced by npm OIDC Trusted Publishing after `0.1.0` exists) are not created yet.
6. The pre-public `gitleaks` full-history scan and internal-doc hygiene pass are done by the relicense PR (R2 below); see `docs/features/licensing-and-distribution.md`.

This spec inventories what is done, defines the small prep PRs (R1–R3), gives the owner's exact ordered manual checklist, provides a dual Bun + npm post-publish verification script, and documents rollback constraints.

### Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                      | Why                                                                                                                                                                                                                  | ADR / Spec           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| D1  | Cut the first release (`v0.1.0`) strictly through CI (`release-please` → `release.yml` `verify` → `publish`), never from a laptop. Ship the `bun pm pack` tarball verified in `verify`, never `npm publish` from the package directory.                                                                                       | `AGENTS.md:15, 20`; empirically verified that `bun pm pack` resolves all `catalog:` and `workspace:*` entries while `npm pack` leaves `"zod": "catalog:"` and `catalog:` peer ranges.                                | ADR 0201 / ADR 0402  |
| D2  | Flip `niway-dev/admin-kit` from **private** to **public** (after `gitleaks` + doc hygiene in R2) **before** cutting `v0.1.0`.                                                                                                                                                                                                 | `npm publish --provenance` fails on private repos; going public on GitHub Free also unlocks `environment: release` secrets/tag rules, `v*` tag rulesets, branch rulesets, and free standard `ubuntu-latest` minutes. | ADR 0901 / NIW2-656  |
| D3  | Authenticate `v0.1.0` with a short-lived granular `NPM_TOKEN` stored in the GitHub `release` environment; immediately after `0.1.0` lands on npmjs.com, enable npm OIDC Trusted Publishing and delete `NPM_TOKEN` (PR R3).                                                                                                    | npm Trusted Publishers can only be configured per package _after_ the package exists on npm; bootstrapping once with a scoped token keeps CI as the sole publisher and then eliminates all static npm credentials.   | ADR 0201 amendment   |
| D4  | Finish NIW2-305's remaining workflow hardening in PR R1 before the first tag: fix RelayRunner SHA pinning (or drop RelayRunner once public/billing is clear), move `release-please.yml` to a GitHub App token, add `RELEASE_ACTOR` gate + `record` job, remove hardcoded `bun-version`, and add `bump-minor-pre-major: true`. | `scripts/workflows.test.ts` is currently failing on `main`; without `bump-minor-pre-major: true`, a future `feat!:` could jump to `1.0.0`; without a real token, `release-please` cannot open the release PR.        | ADR 0201, 0202, 0203 |
| D5  | Verify every release by installing `@niway/admin-kit@<version>` into **both** a fresh Bun app and a fresh npm app (checking resolved manifest, provenance, integrity, ESM imports, `.d.ts` types, `admin.css` + fonts, and `admin-kit` CLI).                                                                                  | Bun and npm differ on peer resolution (`npm` auto-installs peers) and `catalog:` handling; proving both catches consumer failures immediately.                                                                       | New                  |
| D6  | Never rely on `npm unpublish` as a rollback plan; recover from a bad release with `npm deprecate` + a forward `fix:` patch release.                                                                                                                                                                                           | npm permanently forbids republishing a deleted version number, and unpublishing breaks downstream lockfiles.                                                                                                         | New                  |

### Open questions for the owner

1. **GitHub App (`niway-release`) vs fine-grained PAT for `release-please.yml`:** ADR 0202 recommends a `niway-dev` org GitHub App (`RELEASE_APP_CLIENT_ID` + `RELEASE_APP_PRIVATE_KEY`, `RELEASE_ACTOR = <app-slug>[bot]`) so `verify` can distinguish a release-please tag from a laptop push. Should PR R1 wire the GitHub App path, or do you want the 2-minute fine-grained PAT fallback for `v0.1.0`? _Recommend: GitHub App (takes ~5 minutes once, never expires, keeps ADR 0201's actor gate strong)._
2. **Keep or remove RelayRunner after going public:** Once `niway-dev/admin-kit` is public and the org billing lock is cleared, standard GitHub-hosted `ubuntu-latest` runners are free and unlimited for public repositories. Should PR R1 remove RelayRunner from `validate.yml`, `example.yml`, and `lowest-peers.yml`, or keep RelayRunner and pin its `uses:` to a 40-hex commit SHA? _Recommend: pin by SHA in PR R1 if flipping public comes later, or remove RelayRunner right after flipping public so `ubuntu-latest` runs directly with zero third-party workflow relay._
3. **Timing relative to Track 1 (`2026-12-20-provider-ports-and-gaps.md`):** Cut `v0.1.0` immediately (so the first consumer can consume `@niway/admin-kit` from npm right away) and ship Units U1–U4 as `0.2.0`, OR land U1–U4 first and cut `v0.1.0` with the first consumer's gaps closed? _Recommend: cut `v0.1.0` now to prove the entire release pipeline end-to-end while the surface is small, then ship U1–U4 as `0.2.0`._
4. **Optional peer deps (`peerDependenciesMeta`) in `0.1.0`:** Today `packages/admin-kit/package.json:93-97` marks `better-auth`, `react`, and `react-dom` as required peer dependencies. In a backend-only npm app (e.g. a Cloudflare Worker without React), `npm install @niway/admin-kit` will auto-install `react` and `react-dom`. Mark `react` and `react-dom` optional in `peerDependenciesMeta` before `0.1.0`? _Recommend: yes — 4 lines in `packages/admin-kit/package.json`, no breaking change._

### Out of scope

- Publishing individual internal `@admin-kit/*` workspace packages (they stay `"private": true`, bundled into `@niway/admin-kit` by `tsdown`).
- Publishing to GitHub Packages (prohibited by `docs/features/licensing-and-distribution.md` and `packages/admin-kit/src/exports.test.ts:218-225`).
- Changing the package name (`@niway/admin-kit`) or license (`Apache-2.0`, see `docs/features/licensing-and-distribution.md`).

---

## Current state vs blockers (verified 2026-12-20)

All facts below were verified directly from `origin/main` (`08158d0`), live GitHub API calls on `niway-dev/admin-kit`, `npm view`, and local `bun pm pack` inspection.

### Already done

| Area                  | Verified evidence in repository                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package manifest      | `packages/admin-kit/package.json:1-101`: `name: "@niway/admin-kit"`, `version: "0.0.0"`, `license: "Apache-2.0"`, `publishConfig: { access: "public", provenance: true }` (lines 53–56), no `registry` field, `files: ["dist", "LICENSE", "README.md"]` (lines 15–19), complete `exports` map for `.`, `./waitlist`, `./early-access`, `./features`, `./client`, `./react`, `./admin`, `./admin.css`, `./package.json` (lines 21–52), `bin.admin-kit: "./dist/cli.js"` (lines 12–14).                                                                                                                                    |
| Bundle & CSS/fonts    | `packages/admin-kit/tsdown.config.ts:11-48`: bundles all 7 `@admin-kit/*` workspace packages + tree-shaken `lucide-react`; compiles StyleX + self-hosted Geist fonts into `dist/admin.css`; `dts: { eager: true }` under one TS program (`exports.test.ts:249-270`); copies root `LICENSE` into `packages/admin-kit/LICENSE` on `build:done` (line 45).                                                                                                                                                                                                                                                                     |
| Tarball packing       | Empirically verified `bun pm pack` on `packages/admin-kit` resolves `"zod": "catalog:"` → `"^4.5.4"`, `"better-auth": "catalog:"` → `"^1.7.7"`, `"react"`/`"react-dom"` → `"^19.0.0"`, and `"@admin-kit/*": "workspace:*"` → `"0.0.0"`, leaving **zero** `"catalog:` or `"workspace:` strings in `package/package.json`.                                                                                                                                                                                                                                                                                                    |
| Export & public tests | `packages/admin-kit/src/exports.test.ts:30-270`: verifies every subpath resolves and imports in Node, `admin-kit --help` runs, `admin.css` self-hosts fonts and only styles `.ak-*`/`:root`, every built JS import is declared in `dependencies`/`peerDependencies`, `publishConfig` is public + provenance, the GitHub Packages registry host appears nowhere in the repo, and all other workspace packages are `private: true`.                                                                                                                                                                                           |
| Release workflow core | `.github/workflows/release.yml:36-139`: triggers on `v*` tags only; `permissions: {}` at top level; `verify` (`contents: read`) checks `git merge-base --is-ancestor "$GITHUB_SHA" origin/main` (lines 58–65), runs `bun install --frozen-lockfile --ignore-scripts` and `bun run verify`, checks tag equals `v$VERSION` (lines 77–84), packs with `bun pm pack`, fails if `catalog:`/`workspace:` remains (lines 95–98), uploads `admin-kit-tarball`; `publish` (`needs: verify`, `environment: release`, `id-token: write`, no checkout, no `bun install`) runs `npm publish tarball/*.tgz --provenance --access public`. |
| Release-please config | `release-please-config.json:1-70` & `.release-please-manifest.json:1-3`: version starts at `0.0.0`; `extra-files` keeps `packages/admin-kit/package.json` `$.version` in sync (lines 8–14). Confirmed zero `BREAKING CHANGE` or `!:` commits on `main`, so the first release will cut `0.1.0` (not `1.0.0`).                                                                                                                                                                                                                                                                                                                |
| Dependabot & docs     | `.github/dependabot.yml` configured; `yaml` in root `package.json:53`; `packages/admin-kit/README.md` and `apps/documentation/src/content/docs/getting-started.md` already document public npm installation.                                                                                                                                                                                                                                                                                                                                                                                                                |

### What blocks the first publish

| #   | Blocker                                                                             | Exact evidence (observed 2026-12-20)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Unblocked by            |
| --- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| B1  | **Repository is still `PRIVATE` on GitHub**                                         | `gh api repos/niway-dev/admin-kit` → `private: true, visibility: "private"`. `npm publish --provenance` (`release.yml:137`) **fails** on private repos, and GitHub Free disables `environment: release` secrets/rulesets while private.                                                                                                                                                                                                                                                                          | PR R2 + Owner Step B    |
| B2  | **`scripts/workflows.test.ts` is RED on `main`**                                    | Commit `08158d0` added unpinned `uses: relayrunner/actions/.github/workflows/relay.yml@v1` to `validate.yml:22`, `example.yml:37`, `lowest-peers.yml:37`. Live run `50393218675` (`Validate ✅`) failed at `scripts/workflows.test.ts:42` with those exact 3 lines. Because `release.yml:75` runs `bun run verify`, **`verify` will fail on every release tag** until fixed.                                                                                                                                     | PR R1                   |
| B3  | **`niway-dev` org GitHub Actions billing failure blocks every `ubuntu-latest` job** | Live run `50403409122` (`Release Please 🏷️` on `main`, 2026-12-18) failed with 0 steps executed and annotation: `"The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings"`. Both `release-please.yml:21` and `release.yml:49, 113` run on `ubuntu-latest`.                                                                                                                                | Owner Step A (+ Step B) |
| B4  | **`release-please.yml` auth is broken + NIW2-305 workflow gaps remain unmerged**    | `release-please.yml:24, 33` still uses `environment: production` + `secrets.RELEASE_PLEASE_TOKEN`. Live API shows `0` repo secrets, `0` repo variables, and only `["production"]` environment. Also pending from NIW2-305: `RELEASE_ACTOR` gate and `record` job in `release.yml`, single Bun pin (`bun-version: 1.3.14` still hardcoded in 4 workflows vs ADR 0203), `lowest-peers.yml` candidate-tier trigger (failed on run `50393219093`), and `bump-minor-pre-major: true` in `release-please-config.json`. | PR R1 + Owner Step D    |
| B5  | **npm `@niway` scope, `release` environment, and `NPM_TOKEN` do not exist**         | `npm view @niway/admin-kit` → `E404`. `gh api repos/niway-dev/admin-kit/environments` → `["production"]` (no `release` environment, no `NPM_TOKEN`).                                                                                                                                                                                                                                                                                                                                                             | Owner Steps C & E       |
| B6  | **Pre-public `gitleaks` scan and internal-doc review (done by the relicense PR, R2)**                | Audit only ran a pattern scan (`docs/plans/NIW2-347-audit-findings.md:43`). Internal artifacts/notes still live in `docs/plans/NIW2-347-audit-findings.md:3` (private Claude artifact link) and `docs/plans/NIW2-347-ak-15-handoff.md:5, 13, 59, 174, 176` (private links, SSH key path, local dev creds). `AGENTS.md:3` and `CONTRIBUTING.md:3` still call the package/repo "private". `gh api` reports `license: "NOASSERTION"` (verify root `LICENSE` formatting).                                            | PR R2 + Owner Step B    |

---

## Step-by-step implementation units (repo PRs)

### Unit R1 — Fix CI workflows and finish NIW2-305 release hardening

- **Dependencies:** None (must land **before** cutting `v0.1.0`).
- **Files to touch:**
  - `.github/workflows/validate.yml`, `example.yml`, `lowest-peers.yml`:
    - Pin `relayrunner/actions/.github/workflows/relay.yml` to a full 40-hex commit SHA + `# v1` comment (or remove RelayRunner jobs if the owner flips visibility and clears billing first).
    - Remove hardcoded `bun-version: 1.3.14` from `oven-sh/setup-bun` steps (ADR 0203: single source in root `package.json` `packageManager`).
    - Narrow `lowest-peers.yml` trigger to `pull_request` on `release-please--*` branches + `workflow_dispatch` (NIW2-305 D6), and investigate/fix run `50393219093`'s `bun install --ignore-scripts` failure under lowest peers.
  - `.github/workflows/release-please.yml`:
    - Remove `environment: production` (line `24`).
    - Replace raw PAT with `actions/create-github-app-token` (SHA-pinned) using `client-id: ${{ vars.RELEASE_APP_CLIENT_ID }}`, `private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}`, `permission-contents: write`, `permission-pull-requests: write`, `permission-issues: write` (ADR 0202). If the owner chooses the PAT fallback (Open Question 1), read repository-level `${{ secrets.RELEASE_PLEASE_TOKEN }}` with no `environment:`.
  - `.github/workflows/release.yml`:
    - Remove hardcoded `bun-version: 1.3.14` (line `69`).
    - Add pre-checkout actor gate in `verify`: fail unless `github.actor == vars.RELEASE_ACTOR` (and print `github.actor` so the first real run confirms `<app-slug>[bot]`, ADR 0201).
    - Write `sha512` checksum to `GITHUB_STEP_SUMMARY` and pass it as a `verify` job output (`outputs.tarball_name`, `outputs.sha512`).
    - Add `record` job (`needs: [verify, publish]`, `permissions: { contents: write }`, no `id-token`, no `bun install`) that appends an `Integrity` section (tarball filename, `sha512`, workflow run URL) to the GitHub Release via `gh release edit "$GITHUB_REF_NAME"`.
  - `release-please-config.json`:
    - Add `"bump-minor-pre-major": true` and `"bump-patch-for-minor-pre-major": true` at root (or package level) so pre-1.0 releases stay in `0.x` even if a `feat!:` / `BREAKING CHANGE:` lands later (NIW2-656 D5).
  - `packages/admin-kit/package.json` (if Open Question 4 approved):
    - Add `"peerDependenciesMeta": { "react": { "optional": true }, "react-dom": { "optional": true } }`.
  - `scripts/workflows.test.ts`:
    - Add invariants from NIW2-305:
      - No workflow passes `bun-version:` to `setup-bun`; root `package.json` `packageManager` matches `/^bun@\d+\.\d+\.\d+$/`.
      - `release.yml` `verify` has the `RELEASE_ACTOR` gate before `actions/checkout`, the `origin/main` ancestry check, and the `v$VERSION` check.
      - `release.yml` `publish` has no `actions/checkout`, no `bun install`, and only `tar` / `npm publish` `run:` steps.
      - `release.yml` `record` job does not hold `id-token: write`.
- **Tests & verification:**
  - `bun run verify` passes locally and `Validate ✅` passes in CI.
- **Acceptance criteria:**
  - [ ] `scripts/workflows.test.ts` is green on every workflow file.
  - [ ] `release-please.yml` declares no `environment:` and uses the chosen App/PAT token.
  - [ ] `release.yml` enforces actor gate, main ancestry, version match, `catalog:` absence, provenance publish from packed tarball, and `record` checksum job.
  - [ ] `release-please-config.json` keeps pre-1.0 versions in `0.x`.

### Unit R2 — Pre-public security & documentation hygiene

> Status: done by the relicense PR (Apache-2.0, `docs/features/licensing-and-distribution.md`): gitleaks scan, doc hygiene, `AGENTS.md`/`CONTRIBUTING.md` wording and license detection. The list below is kept as the checklist it satisfied.

- **Dependencies:** None (must land **before** flipping repository visibility to public).
- **Files to touch:**
  - Run `gitleaks detect --source . --verbose` across full git history (`--log-opts="--all"`). If any secret is found, rotate it and scrub/rewrite history **before** flipping public. Record the scan result (date, tool version, commit SHA, findings count) in the PR description.
  - `AGENTS.md:3`: change `` `@niway/admin-kit` is a **private** package `` → `` `@niway/admin-kit` is a **public** package (Apache-2.0) ``.
  - `CONTRIBUTING.md:3`: replace `This repository is private.` with public-repo contribution wording + note on release gate and Bun pin.
  - `docs/plans/NIW2-347-audit-findings.md:3` & `docs/plans/NIW2-347-ak-15-handoff.md`: remove private `claude.ai/artifact/...` URLs, the local SSH key filename, Claude Design project ID, and any internal Linear/env notes that should not be public (or delete superseded working docs since git history check is already done — note: deleting a file does **not** remove it from git history, so confirm nothing in those commits is actually secret; only sensitive credentials require history rewrite!).
  - Root `LICENSE`: check why `gh api` reported `license: "NOASSERTION"` (typically minor whitespace or header mismatch vs the standard Apache-2.0 text) and ensure GitHub detects `Apache-2.0`.
- **Tests & verification:**
  - `gitleaks` exits `0` with `0` leaks on full history.
  - `bun run verify` passes.
- **Acceptance criteria:**
  - [ ] Full git history scanned with `gitleaks` and confirmed clean.
  - [ ] No stale "private package / private repository" statements remain in `AGENTS.md` or `CONTRIBUTING.md`.
  - [ ] Owner has reviewed `docs/plans/NIW2-347-*` for public comfort.

### Unit R3 — Switch `release.yml` to npm OIDC Trusted Publishing (immediately after `v0.1.0`)

- **Dependencies:** `v0.1.0` published on npmjs.com + Owner Step G completed.
- **Files to touch:**
  - `.github/workflows/release.yml`:
    - Upgrade `actions/setup-node` to `node-version: 24` (ships npm 11.5.1+, which is required for tokenless npm OIDC Trusted Publishing — Node 22 ships npm 10.x, which requires `NODE_AUTH_TOKEN` unless npm is upgraded explicitly).
    - Remove `env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` from the `Publish with provenance` step (lines `138-139`).
    - Update header comment (lines `19-26`) to reflect Trusted Publishing is active.
  - `scripts/workflows.test.ts`:
    - Add invariant asserting `release.yml` contains no `NPM_TOKEN` or `NODE_AUTH_TOKEN` reference once Trusted Publishing is active.
- **Acceptance criteria:**
  - [ ] `NPM_TOKEN` deleted from GitHub `release` environment and revoked on npmjs.com.
  - [ ] Next patch/minor release (`0.1.1` / `0.2.0`) publishes with provenance via OIDC with zero stored npm secrets.

---

## Owner's manual steps (in exact order)

Nothing in this section can be done by an agent from code. Follow steps A → G in order.

### Step A — Clear `niway-dev` GitHub Actions billing state

1. Open **GitHub → Org `niway-dev` → Settings → Billing and plans**.
2. Resolve the failed payment / billing lock (observed 2026-12-20 on run `50403409122`: `"recent account payments have failed or your spending limit needs to be increased"`).
3. Configure an Actions spending limit and enable 75% / 90% / 100% budget alerts.
4. **Important nuance:** Flipping `admin-kit` to **public** (Step B) makes standard GitHub-hosted `ubuntu-latest` runners free and unlimited for that repository, _but_ an active org-level billing delinquency can still prevent Actions jobs from starting until the billing warning itself is cleared. Verify in the Actions tab after Step B that a test run on `ubuntu-latest` starts cleanly.

### Step B — Pre-public review and flip repository visibility

1. Merge PR **R1** and PR **R2** (confirm `gitleaks` passed with 0 leaks on full history and you are comfortable with git history being public — **this is irreversible**).
2. Open **GitHub → `niway-dev/admin-kit` → Settings → General → Danger Zone → Change repository visibility → Make public**.
3. Verify `gh api repos/niway-dev/admin-kit --jq '{visibility, license: .license.spdx_id}'` returns `public`.

### Step C — GitHub repository & org security settings (now unlocked by public visibility on Free)

1. **Create environment `release`:** Repo Settings → Environments → New environment → `release`.
   - Under **Deployment branches and tags**: select **Selected branches and tags** → Add deployment branch or tag rule → **Tag** → `v*`.
   - (Optional) Add **Required reviewers** if you have a second reviewer account (remember: with "Prevent administrators from reviewing their own deployments", a solo owner cannot self-approve, so leave Required reviewers off if solo).
2. **Delete stale `production` environment:** Repo Settings → Environments → `production` → Delete (once PR R1 removes `environment: production` from `release-please.yml`).
3. **Create `v*` tag ruleset:** Repo Settings → Rules → Rulesets → New tag ruleset:
   - Target: `refs/tags/v*`
   - Rules: Restrict creations, Restrict updates, Restrict deletions
   - Bypass list: add the release GitHub App (`niway-release`) only.
4. **Create `main` branch ruleset:** Repo Settings → Rules → Rulesets → New branch ruleset:
   - Target: default branch (`main`)
   - Require a pull request before merging; require status check **`Validate ✅`** only.
   - **Never** require `Example 🧪` or `Lowest peers 🔻` (both are path-filtered / conditional and will block merges permanently when skipped).
5. **Actions permissions:** Repo Settings → Actions → General:
   - Workflow permissions: **Read repository contents and packages**; keep "Allow GitHub Actions to create and approve pull requests" **off**.
   - Actions permissions: allow GitHub-owned actions plus `oven-sh/setup-bun@*`, `googleapis/release-please-action@*`, `actions/create-github-app-token@*` (and `relayrunner/actions@*` if kept); tick **Require actions to be pinned to a full-length commit SHA**.
6. **Code security & releases:**
   - Repo Settings → Code security: enable Dependency graph, Dependabot alerts, Dependabot security updates.
   - Repo Settings → General → Releases: enable **Immutable releases** if offered.
   - Org Settings → Authentication security: enable **Require two-factor authentication**.

### Step D — Configure release-please automation identity (ADR 0202)

1. **Create GitHub App (recommended):** Org `niway-dev` → Settings → Developer settings → GitHub Apps → New GitHub App:
   - Name: `niway-release` (or similar)
   - Homepage URL: `https://github.com/niway-dev/admin-kit`
   - Webhook: **uncheck Active**
   - Repository permissions: **Contents: Read and write**, **Pull requests: Read and write**, **Issues: Read and write**
   - Generate a private key (`.pem` file).
   - Install the App on **`niway-dev/admin-kit` only**.
2. **Store App settings on `niway-dev/admin-kit`** (Repo Settings → Secrets and variables → Actions → **Repository** level, NOT environment level):
   - Repository **variable** `RELEASE_APP_CLIENT_ID` = the App's Client ID
   - Repository **secret** `RELEASE_APP_PRIVATE_KEY` = full contents of the `.pem` file
   - Repository **variable** `RELEASE_ACTOR` = `<app-slug>[bot]` (e.g. `niway-release[bot]`; confirm exact value in the first `release.yml` log)
3. _(Fallback only if declining the App):_ create a fine-grained PAT scoped to `niway-dev/admin-kit` only (Contents RW, Pull requests RW, Issues RW, max 1-year expiry), store as repository secret `RELEASE_PLEASE_TOKEN`, and set `RELEASE_ACTOR` = `csdev19`.

### Step E — Set up npm `@niway` scope and bootstrap `NPM_TOKEN`

1. Sign in to [npmjs.com](https://www.npmjs.com/) (with 2FA enabled on your npm account).
2. Confirm the **`@niway` organization** exists (or create it under Free public packages at `npmjs.com/org/create`). Ensure your npm user has publish rights to `@niway`.
3. Create a **Granular Access Token** for the bootstrap `0.1.0` publish:
   - Expiration: **7 days** (will be revoked right after Step G)
   - Packages and scopes: **Read and write** on scope `@niway` (or "All packages" if npm requires it before the first package in a new scope exists)
   - Tick **Bypass two-factor authentication (2FA)** (required for CI automation)
4. Store the token in **GitHub → `niway-dev/admin-kit` → Settings → Environments → `release` → Environment secrets → `NPM_TOKEN`**.

### Step F — Cut the first release (`v0.1.0`)

1. Push/merge PR R1 & R2 to `main` (or trigger a commit on `main` if release-please hasn't run since Step D).
2. Confirm **`Release Please 🏷️`** runs green on `main` and opens PR `chore(main): release 0.1.0` (`release-please--branches--main`).
3. Inspect the release PR diff:
   - `.release-please-manifest.json` → `".": "0.1.0"`
   - `package.json` → `"version": "0.1.0"`
   - `packages/admin-kit/package.json` → `"version": "0.1.0"`
   - `CHANGELOG.md` → clean 0.1.0 notes
   - Wait for `Lowest peers 🔻` on the release PR to pass.
4. **Merge the release PR.** This cuts tag `v0.1.0`, creates GitHub Release `v0.1.0`, and triggers **`Publish to npm 📦`** (`release.yml`):
   - `verify` checks `RELEASE_ACTOR`, `origin/main` ancestry, `bun run verify`, tag == `v0.1.0`, `bun pm pack`, zero `catalog:`/`workspace:`, uploads tarball.
   - `publish` downloads tarball and runs `npm publish tarball/*.tgz --provenance --access public`.
   - `record` appends tarball name, `sha512`, and run URL to the GitHub Release notes.
5. Run the **Verification checklist** below immediately.

### Step G — Switch to npm OIDC Trusted Publishing and delete `NPM_TOKEN`

1. Open `https://www.npmjs.com/package/@niway/admin-kit/access` → **Publishing access / Trusted publisher** → Add GitHub Actions:
   - Organization / owner: `niway-dev`
   - Repository: `admin-kit`
   - Workflow filename: `release.yml`
   - Environment name: `release`
2. Merge PR **R3** (upgrades `publish` to Node 24 / npm >= 11.5.1 and removes `NODE_AUTH_TOKEN`).
3. Delete `NPM_TOKEN` from GitHub `release` environment secrets and **revoke** the granular token on npmjs.com.

---

## Verification checklist (post-publish)

Run every check below against the published version (`VERSION=0.1.0`) from a clean temporary directory outside the monorepo.

### 1. Registry metadata, provenance, and integrity match

```bash
VERSION=0.1.0

# Confirm public visibility, resolved dependencies (ZERO catalog:/workspace:), and provenance
npm view "@niway/admin-kit@${VERSION}" name version license dependencies peerDependencies dist.integrity dist.attestations

# Verify npm CLI cryptographic provenance attestation
npm audit signatures # (run inside the fresh npm app below)

# Compare dist.integrity against the sha512 appended by the `record` job in GitHub Release v0.1.0
GH_TOKEN="$(gh auth token --hostname github.com --user csdev19)" \
  gh release view "v${VERSION}" --repo niway-dev/admin-kit --json body --jq .body
```

Expected:

- `dependencies.zod` is a semver range (e.g. `^4.5.4`), **not** `catalog:`.
- `peerDependencies` (`better-auth`, `react`, `react-dom`) are semver ranges, **not** `catalog:`.
- `dist.attestations.provenance.predicateType` is present (`https://slsa.dev/provenance/v1`).
- `dist.integrity` (`sha512-...`) matches the GitHub Release `Integrity` section byte-for-byte.

### 2. Fresh **Bun** consumer app smoke test

```bash
TMP_BUN=$(mktemp -d)
cd "$TMP_BUN"
bun init -y
bun add "@niway/admin-kit@${VERSION}" better-auth react react-dom
bun add -d typescript @types/react @types/react-dom

# 2a. Confirm installed package.json has zero catalog:/workspace: specifiers
! grep -Eq '"(catalog|workspace):' node_modules/@niway/admin-kit/package.json

# 2b. Confirm every JS subpath imports cleanly in Bun
bun -e "
for (const sub of ['', '/waitlist', '/early-access', '/features', '/client', '/react', '/admin']) {
  const m = await import('@niway/admin-kit' + sub);
  if (Object.keys(m).length === 0) throw new Error('Empty export: ' + sub);
  console.log('OK', '@niway/admin-kit' + sub, Object.keys(m).length);
}
"

# 2c. Confirm CSS export & self-hosted font files exist
bun -e "
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const cssPath = fileURLToPath(import.meta.resolve('@niway/admin-kit/admin.css'));
const css = readFileSync(cssPath, 'utf8');
if (!css.includes('AdminKit Geist')) throw new Error('Missing self-hosted font rule');
for (const [, rel] of css.matchAll(/url\(([^)]+)\)/g)) {
  const clean = rel.replace(/[\"']/g, '');
  if (!existsSync(join(dirname(cssPath), clean))) throw new Error('Missing font asset: ' + clean);
}
console.log('CSS + fonts OK:', cssPath);
"

# 2d. Confirm CLI bin runs
bunx admin-kit --help | grep -q 'Usage: admin-kit'

# 2e. Confirm TypeScript .d.ts resolution across every subpath
cat <<'EOF' > check.ts
import { policies, type HostUser } from '@niway/admin-kit'
import { waitlist } from '@niway/admin-kit/waitlist'
import { earlyAccess } from '@niway/admin-kit/early-access'
import { features } from '@niway/admin-kit/features'
import { createAdminKitClient, waitlistClient } from '@niway/admin-kit/client'
import { AdminKitProvider, WaitlistForm } from '@niway/admin-kit/react'
import { AdminPanel } from '@niway/admin-kit/admin'
void [policies, waitlist, earlyAccess, features, createAdminKitClient, waitlistClient, AdminKitProvider, WaitlistForm, AdminPanel]
export type Check = HostUser
EOF
cat <<'EOF' > tsconfig.json
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler", "strict": true, "skipLibCheck": false, "jsx": "react-jsx", "noEmit": true } }
EOF
bunx tsc --noEmit
rm -rf "$TMP_BUN"
```

### 3. Fresh **npm (Node 20+)** consumer app smoke test

```bash
TMP_NPM=$(mktemp -d)
cd "$TMP_NPM"
npm init -y
npm pkg set type=module
npm install "@niway/admin-kit@${VERSION}" better-auth react react-dom
npm install -D typescript @types/react @types/react-dom

# 3a. Verify npm provenance signature cryptographically
npm audit signatures

# 3b. Confirm zero catalog:/workspace: in installed manifest
! grep -Eq '"(catalog|workspace):' node_modules/@niway/admin-kit/package.json

# 3c. Confirm every subpath imports cleanly in Node ESM
node --input-type=module -e "
for (const sub of ['', '/waitlist', '/early-access', '/features', '/client', '/react', '/admin']) {
  const m = await import('@niway/admin-kit' + sub);
  if (Object.keys(m).length === 0) throw new Error('Empty export: ' + sub);
  console.log('OK', '@niway/admin-kit' + sub, Object.keys(m).length);
}
console.log('CSS OK:', import.meta.resolve('@niway/admin-kit/admin.css'));
"

# 3d. Confirm CLI bin runs via npx
npx --no-install admin-kit --help | grep -q 'Usage: admin-kit'

# 3e. Confirm TypeScript types under NodeNext / Bundler resolution
cat <<'EOF' > check.ts
import { policies } from '@niway/admin-kit'
import { waitlist } from '@niway/admin-kit/waitlist'
import { earlyAccess } from '@niway/admin-kit/early-access'
import { features } from '@niway/admin-kit/features'
import { createAdminKitClient } from '@niway/admin-kit/client'
import { WaitlistForm } from '@niway/admin-kit/react'
import { AdminPanel } from '@niway/admin-kit/admin'
void [policies, waitlist, earlyAccess, features, createAdminKitClient, WaitlistForm, AdminPanel]
EOF
cat <<'EOF' > tsconfig.json
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler", "strict": true, "skipLibCheck": false, "jsx": "react-jsx", "noEmit": true } }
EOF
npx tsc --noEmit
rm -rf "$TMP_NPM"
```

### Acceptance criteria for `v0.1.0`

- [ ] Both Bun and npm smoke scripts exit `0` with zero errors.
- [ ] `npm audit signatures` reports verified provenance signature for `@niway/admin-kit@0.1.0`.
- [ ] `dist.integrity` matches the GitHub Release `Integrity` section.
- [ ] `NPM_TOKEN` has been replaced by Trusted Publishing (PR R3) and revoked.

---

## Rollback and recovery note

**A published npm version can NEVER be republished.** Once `@niway/admin-kit@0.1.0` hits `registry.npmjs.org`, the version string `0.1.0` is permanently burned — even if unpublished.

### If a published version is broken (missing file, bad export, regression)

1. **Do NOT attempt to re-tag or republish the same version.**
2. **Deprecate the broken version immediately** (prevents new installs from picking it silently and warns existing users):
   ```bash
   npm deprecate "@niway/admin-kit@0.1.0" "Broken release: <short reason>. Upgrade to 0.1.1."
   ```
3. **Ship a forward patch release (`0.1.1`):**
   - Land a `fix:` PR on `main` with a regression test covering what broke.
   - Let `release-please` open `chore(main): release 0.1.1`, verify `Validate ✅` + `Lowest peers 🔻`, and merge to publish `0.1.1`.
4. _(Last resort — severe secret leak or completely uninstallable package within 72 hours of publish and with zero public dependents):_ `npm unpublish @niway/admin-kit@0.1.0` is permitted by npm policy only inside the 72-hour window with no dependents; even then, `0.1.0` remains permanently blocked from reuse and the replacement must be `0.1.1`.

### If `release.yml` fails _before_ publishing to npm

- **`verify` failed (e.g. `workflows.test.ts` red, `RELEASE_ACTOR` mismatch, `catalog:` check):** Nothing reached npm. Delete the orphan tag and GitHub Release (`gh release delete v0.1.0 --cleanup-tag`), fix the root cause on `main`, and cut the release again (or revert the release commit if needed — easier: let `fix:` bump to `0.1.1` if the release commit is already on `main`).
- **`publish` failed before npm accepted the tarball (e.g. `NPM_TOKEN` missing/403, provenance 422 because repo still private):** Nothing reached npm. Fix the setting (Steps B/E) and click **Re-run failed jobs** on the `release.yml` workflow run (the verified tarball artifact stays retained for 1 day, `release.yml:108`).
- **`record` failed after `publish` succeeded:** The package **is live on npm**. Do not republish; re-run only the `record` job (or edit the GitHub Release notes manually with the `sha512` printed by `verify`).

---

## Risks and mitigations

| Risk                                                                                              | Impact                                                                    | Mitigation                                                                                                                           |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Flipping repo public exposes a secret in old git commits                                          | Credential compromise; git history on public GitHub is mirrored forever   | Mandatory `gitleaks` full-history scan in R2 before Step B; rotate & rewrite history before flipping if anything appears.            |
| Org billing failure keeps blocking `ubuntu-latest` even after repo is public                      | `release-please.yml` and `release.yml` still fail with 0 steps            | Clear billing state in `niway-dev` Org Settings (Step A) and verify a real `ubuntu-latest` run starts before merging the release PR. |
| `github.actor` for GitHub App tag push differs from `<app-slug>[bot]` (ADR 0201 reopen condition) | First `release.yml` `verify` fails on actor gate                          | `verify` prints `github.actor`; nothing publishes on failure; update `RELEASE_ACTOR` variable and re-run `release.yml`.              |
| Node 22 ships npm 10.x, which does not support tokenless npm OIDC Trusted Publishing              | PR R3 fails `npm publish` with `ENEEDAUTH` after deleting `NPM_TOKEN`     | PR R3 explicitly upgrades `publish` job to `node-version: 24` (npm >= 11.5.1) before removing `NODE_AUTH_TOKEN`.                     |
| `packages/admin-kit` `devDependencies` show `"@admin-kit/*": "0.0.0"` in packed manifest          | Cosmetic only (package managers ignore `devDependencies` of dependencies) | Confirmed clean by `bun pm pack` inspection; verify via both Bun and npm consumer smoke tests in Verification checklist.             |

---

## Change log

| Date       | Change                                                                           | Approved by |
| ---------- | -------------------------------------------------------------------------------- | ----------- |
| 2026-12-20 | Proposed first-npm-release spec & owner runbook based on live repo/CI inspection | pending     |
