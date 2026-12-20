# NIW2-305: AK-11 Release pipeline and supply-chain hardening

> Proposed spec, awaiting Cristian's approval. Design only: the decisions below are recorded before the remaining code lands, and the "Repository state" section says what the branch already contains.
> Path: `docs/specs/NIW2-305-ak-11-release-hardening.md` · Linear: https://linear.app/niway/issue/NIW2-305 · Epic: NIW2-245 (Admin Kit v0.1) · Branch: `feature/niw2-305-ak-11-release-pipeline-and-supply-chain-hardening`
> ADRs created here are numbered from 0201 because other agents create ADRs in parallel on other branches; `docs/adr/` did not exist before this spec.

## One-minute block

### Summary

`@niway/admin-kit` is published privately to GitHub Packages from a `v*` tag cut by release-please. The audit (S5, S14, I4, I5) found that any `v*` tag push published with `packages: write`, actions were pinned by tag, there was no Dependabot, the release-please job held a long-lived PAT, and 24 advisories sat in dev tooling. The branch already splits the release into `verify` (read-only, runs repository code) and `publish` (write access, installs nothing, ships the verified `dist/`), pins every action by SHA, adds Dependabot, adds workflow invariant tests and a lowest-peers run, and upgrades the dev tooling (24 advisories to 1 moderate).

Three facts found while writing this spec change the design, and the branch does not reflect them yet:

1. **The `niway-dev` organization is on the GitHub Free plan and the repository is private.** The API answers `Upgrade to GitHub Pro or make this repository public` for rulesets and branch protection. Required reviewers on environments are Enterprise-only for private repositories; deployment tag patterns and environment secrets need Pro or Team. So the `release` environment gate the branch declares is **inert today**, the `v*` tag ruleset cannot be created, and no status check can be made required.
2. **release-please has failed on every push to `main`** with `Input required and not supplied: token`: `RELEASE_PLEASE_TOKEN` was never created, and the `production` environment it was meant to live in cannot hold secrets on this plan. No release PR, tag, release or package has ever existed.
3. **`npm publish` from the package directory ships `"zod": "catalog:"` and `catalog:` peer ranges** (reproduced locally: `npm pack` keeps them, `bun pm pack` resolves them). The first release would have been uninstallable. The publish must ship the tarball that `bun pm pack` produced in `verify`.

The design therefore moves the tag-origin gate into code (ancestry to `main`, version equals tag, and the pusher is the release automation's own identity), authenticates release-please as a GitHub App so that identity is distinguishable, publishes the packed tarball instead of the directory, and hands the owner an honest settings checklist that separates what works on the Free plan from what needs Team or Enterprise.

### Decisions

| #   | Decision                                                                                                                                                                                                                                                                         | Why                                                                                                                                                                                                                                                                                                                                          | ADR                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| D1  | Release pipeline is `verify` (read-only, installs and runs repository code, packs the tarball) then `publish` (`packages: write`, installs nothing, publishes that exact tarball). The tag-origin gate is code: tagged commit reachable from `main`, tag equals package version, and `github.actor` is the release automation identity. `environment: release` stays declared but is documented as inert on the current plan. | A publish step never runs without a verify job on the same SHA (hub R1). Platform gates (rulesets, required reviewers, deployment tags) are unavailable on Free/private, so the only gate that holds today is one the workflow enforces itself. Keeping the environment means the platform gate activates on a plan change without a workflow edit. | ADR 0201 (new)          |
| D2  | release-please authenticates with a GitHub App installation token minted per run by `actions/create-github-app-token`; the App's private key and client id are repository-level secret and variable. A fine-grained PAT stored as a repository secret is the documented fallback. `environment: production` is removed from `release-please.yml`.     | App tokens live one hour, are not tied to a person, and make the tag pusher appear as `<app>[bot]`, which is what lets D1 tell a release-please tag from a laptop tag. Environment secrets do not work on this plan; the PAT design could never have worked here.                                                                                   | ADR 0202 (new)          |
| D3  | Dev-tooling majors (vitest 2 to 5, oxfmt 0.19 to 0.72, astro 5 to 7, starlight, sharp, esbuild override) stay in this ticket as their own commit, reviewed commit by commit in one PR. `embeddedLanguageFormatting: off` stays.                                                                                                                 | They are audit item I4 of this ticket, nothing in them ships to consumers, `bun audit` went from 24 advisories to 1 moderate, and `bun run verify` is the gate either way. A second PR costs a second CI run for a single owner.                                                                                                              | none (spec)             |
| D4  | One source of truth for the Bun version: `packageManager` in the root `package.json`; workflows omit `bun-version` and let `setup-bun` read it. The pin moves to 1.4.2, the version that wrote the lockfile. Contract: `bun install --frozen-lockfile` under the pinned version must pass; newer local Bun versions are allowed.                        | Four workflows and `packageManager` currently repeat `1.3.14`. Measured: Bun 1.3.14 accepts the 1.4.2 lockfile unchanged under `--frozen-lockfile`, so the drift is not a defect today, but a single pin plus an invariant test keeps it that way.                                                                                              | ADR 0203 (new)          |
| D5  | Amended by the [licensing and distribution feature doc](../features/licensing-and-distribution.md): npm provenance is on (`npm publish --provenance --access public` from the `publish` job, `id-token: write`). The verified tarball is still the only thing published; its `sha512` and the run URL are recorded in the GitHub Release notes by a `record` job that holds `contents: write` and nothing else. | The repository is public, so the public registry flow and provenance are available. The checksum stays as a second line of evidence a consumer can compare with `npm view @niway/admin-kit dist.integrity`. | in ADR 0201             |
| D6  | Lowest-peers run moves to the candidate tier: `pull_request` on `release-please--*` branches plus `workflow_dispatch`, advisory, never required. The catalog rewrite script stays.                                                                                                                                                           | It guards the published peer contract, so it belongs before the tag, not on every feature PR (hub: pick the tier by who merges; single owner). It cannot be a required check on this plan anyway, and a path-filtered check must never be required.                                                                                              | none (spec)             |
| D7  | Actions pinned by full SHA with a version comment; Dependabot weekly and grouped for `github-actions` and `bun`; `permissions: {}` at workflow level and least privilege per job; repository default `GITHUB_TOKEN` permissions set to read.                                                                                               | Industry default; Dependabot updates both the SHA and the comment. `default_workflow_permissions` is `write` today.                                                                                                                                                                                                                             | none (spec)             |
| D8  | Owner applies the manual settings checklist below. Items are split into works-on-Free, needs-Team, needs-Enterprise. Upgrading to Team is an open question, not a decision.                                                                                                                                                                      | Several audit recommendations (tag ruleset, required checks, environment reviewers) are plan-gated. Pretending otherwise would ship false confidence.                                                                                                                                                                                      | none (spec)             |

### Open questions

1. **Plan upgrade.** GitHub Team (from memory about $4 per seat per month; the org has 2 seats) unlocks tag rulesets, branch protection with required checks, and deployment tag patterns on environments. Required reviewers for a private repository stay Enterprise-only. Is a tag ruleset worth about $8 a month, or is the code-level gate in D1 enough while the only collaborator is the owner?
2. **GitHub App or PAT.** D2 recommends the App. If the owner prefers the two-minute PAT, D1's actor check compares against the owner's login instead, which cannot tell a bot tag from a laptop tag by the same account; the spec records that weaker guarantee if chosen.
3. **Immutable releases on this plan.** The setting (Settings, General, Releases) went GA on 2025-10-28; the docs do not state plan availability. The owner checks whether the toggle appears; if it does, enable it. Note that release-please creates releases published, so no asset can be attached afterwards; D5 writes to the release notes, which stay editable.
4. **`actions/attest`** is not usable on a private Free repository. If the repository ever becomes public, revisit provenance (ADR 0201 reopen condition).
5. **Org two-factor requirement** is off (`two_factor_requirement_enabled: false`). The owner's account is the trust root of every gate here; enabling it is recommended but is an org policy decision outside this ticket.

### Out of scope

- Publishing anywhere but public npm (see the [licensing and distribution feature doc](../features/licensing-and-distribution.md)).
- Secret scanning and code scanning for the private repository (GitHub Advanced Security).
- Signing commits or tags with Sigstore or GPG.
- Making `Example 🧪` or `Lowest peers 🔻` required checks.
- Fixing the currently failing `Validate ✅` and `Example 🧪` runs on open PRs (other tickets' branches).
- Dependency weight tracking and Turbo remote cache.

## Problem

The audit's supply-chain findings, quoted from `_audit/findings.md`:

- **S5 (Medium):** any `v*` tag push publishes with `packages: write`; no `environment:` gate.
- **S14 (Low):** actions pinned by tag, no Dependabot, release-please job holds a PAT, npm publish without provenance.
- **I4 (Info):** 24 advisories (4 critical) in dev tooling and the docs and playground apps; none ship.
- **I5 (Info):** peer ranges for `better-auth`, `react`, `react-dom` are open `^`; only the newest versions are ever tested.

Plus the three facts in the summary (plan, missing token, `catalog:` in the published manifest), found while writing this spec.

## Goal

A release that cannot publish unverified code, cannot be triggered by anyone but the release automation, ships exactly the bytes that were verified, and keeps its third-party inputs (actions, dependencies) pinned and reviewed. Everything that a GitHub setting must provide is listed for the owner with its plan requirement, so nothing is assumed to be protecting the release when it is not.

## Repository state (honest)

Implemented on this branch (commits `f82d1e2`, `41d3c76`), not pushed, not yet run in CI:

- `release.yml`: `verify` and `publish` jobs, `needs: verify`, `permissions: {}` at workflow level, `packages: write` only on `publish`, `publish` installs nothing and downloads the `dist/` artifact, tag-reachable-from-`main` and tag-equals-version checks, `environment: release`.
- Every action in every workflow pinned by 40-character SHA with a `# vX.Y.Z` comment.
- `.github/dependabot.yml`: weekly, grouped, `github-actions` and `bun`.
- `release-please.yml`: `permissions: {}`, PAT scope documented in comments.
- `lowest-peers.yml` plus `scripts/lowest-peers.ts` and its unit test.
- `scripts/workflows.test.ts`: invariants (SHA pinning, no workflow-level write, no public npm, one `packages: write` job, gated behind an environment, needs a job that runs `bun run verify`, the installing job never writes packages). 13 tests pass locally.
- Dev tooling upgraded; `bun audit`: 1 moderate (`postcss-selector-parser` via starlight, transitive, not shipped).

Pending (this spec's implementation work, in order):

1. `release.yml` `verify`: `bun pm pack --destination` after `bun run verify`; upload the `.tgz` (not `dist/`) as the artifact; compute and print its `sha512` (`shasum -a 512`) and write it to the job summary.
2. `release.yml` `verify`: actor gate, `github.actor == vars.RELEASE_ACTOR` (set to `<app-slug>[bot]`, or to the owner's login under the PAT fallback), failing before checkout so a foreign tag costs seconds.
3. `release.yml` `publish`: `npm publish ./admin-kit-<version>.tgz` from the downloaded artifact; keep `npm pack --dry-run` replaced by `tar -tzf` listing of the tarball. Header rewritten: the environment is inert on Free, what gates the release today, and the plan-gated items.
4. `release.yml` `record` job: `needs: publish`, `permissions: contents: write`, `gh release edit v<version> --notes-file` appending an "Integrity" section (tarball name, `sha512`, run URL). No install, no repository code.
5. `release-please.yml`: `actions/create-github-app-token` step, `token: ${{ steps.app.outputs.token }}`, remove `environment: production`, `permissions: {}` stays. PAT fallback documented in the header.
6. Bun version: `packageManager: bun@1.4.2`; remove `bun-version:` from the four workflows; invariant test that no workflow passes `bun-version` and that `packageManager` matches `^bun@\d+\.\d+\.\d+$`.
7. `lowest-peers.yml`: trigger becomes `pull_request` filtered by `if: startsWith(github.head_ref, 'release-please--')` plus `workflow_dispatch`; path filter removed; header states the tier.
8. `yaml` added to root `devDependencies` (`scripts/workflows.test.ts` imports it today through a hoisted transitive dependency; the audit entry says it was added, it was not).
9. New invariant tests: the publishing job has no `bun install` or `run:` step that executes repository code beyond `npm publish` and `tar`; the publishing job publishes a `.tgz` path; the `record` job has no `packages` permission; no workflow hardcodes a Bun version.
10. `CONTRIBUTING.md` and `AGENTS.md`: one paragraph each on the release gate, the Bun pin, and the settings checklist location.
11. `.github/dependabot.yml`: unchanged, except a comment stating the `catalog:` caveat (see D7 detail).

## Decisions in detail

Each decision lists the options, the recommendation, and the strongest argument against it.

### D1. Environment name and gating

Options:

1. **Keep `environment: release` and add the code-level gate.** The environment does nothing on the Free plan today (no reviewers, no tag patterns, no secrets); the gate that works is in `verify`: tag reachable from `main`, tag equals the package version, and the pusher is the release identity. Recommended. Strongest counter: a declared, inert gate reads like protection to anyone who skims the workflow. Mitigation: the workflow header and this spec say it plainly, and the invariant test names it "latent".
2. **Drop the environment until the plan changes.** Cleaner, no false confidence. Counter: when the plan changes, the gate needs a workflow edit and a review instead of a settings click, and the invariant test loses its hook.
3. **Rename to `production`, one environment for both jobs.** Counter: release-please's job would declare the same environment; the day reviewers or tag patterns are added there, every push to `main` stalls or fails. Two environments cost nothing.

Why `release` and not `production`: the name was chosen on the branch because release-please used `production`. With D2 removing `environment: production` from `release-please.yml`, the collision is gone, but `release` still describes what the environment protects (a package release, not a deployment) and avoids reusing a name that the hub's playbook reserves for deploys.

Why the actor check works: `github.actor` is the account that pushed the tag. A tag created through a GitHub App installation token appears as `<app-slug>[bot]` (from memory; confirm by printing `github.actor` in the first real run). Under the PAT fallback, the actor is the PAT owner, which is also the laptop identity, so the check only excludes other collaborators.

### D2. release-please authentication

Options:

1. **GitHub App installation token** via `actions/create-github-app-token` (client id as a repository variable, private key as a repository secret, `permission-contents: write`, `permission-pull-requests: write`, `permission-issues: write` for labels or `skip-labeling: true`). Recommended. Strongest counter: more setup (create the App, install it on the repository, two settings) and the actor name is from memory. The upside is structural: one-hour tokens, no expiry calendar, no human account as the release identity, and D1 can tell the bot from a person.
2. **Fine-grained PAT** stored as a repository secret (not an environment: environment secrets are unavailable on this plan). Two minutes to set up. Counter: it expires (GitHub caps fine-grained PATs at one year), it is the owner's own identity, and D1 degrades to "any tag by the owner".
3. **`workflow_dispatch` redesign**: let release-please run with `GITHUB_TOKEN` (its tag triggers nothing) and publish from a manually dispatched workflow that takes a tag input. Counter: `workflow_dispatch` checks out whatever ref is passed, so it can ship an unreleased commit (hub playbook warning); it also replaces an automatic, auditable chain with a manual step.

Documented and verified: tags and PRs created with `GITHUB_TOKEN` do not trigger workflows (release-please README quoting GitHub). App tokens do trigger them (community PRs cited in sources; from memory as a GitHub rule).

### D3. Dev-tooling upgrades and `embeddedLanguageFormatting`

Options:

1. **Keep in this ticket, own commit, one PR.** Recommended. Strongest counter: a reviewer gets a 1,045-line lockfile diff next to workflow changes. Mitigation: the commit is first in the stack and reviewable alone; `git bisect` works on commits.
2. **Split into a `build(deps)` PR.** Cleaner separation; counter: a second `Validate` and `Example` run for a single owner, and I4 is this ticket's finding.

`embeddedLanguageFormatting: off`: oxfmt 0.72's default rewrites code fences in Markdown, which changed a JSX snippet in the docs. Turning it off keeps documentation code examples byte-stable; it is a reversible one-line default and needs no ADR.

Measured: `bun audit` 24 advisories (4 critical) before, 1 moderate after (`postcss-selector-parser@6.1.4` under starlight; not in the published package). Vitest 5 runs the suite (13 script tests plus the package suites; `bun run verify` locally on the branch is the evidence, CI has not run).

### D4. Bun version policy

Options:

1. **`packageManager` as the single source; workflows omit `bun-version`.** `oven-sh/setup-bun` reads `packageManager`, then `engines.bun`, then falls back to `latest`. Recommended, with an invariant test guarding against the `latest` fallback (a malformed field would silently float). Strongest counter: a reader of a workflow no longer sees the version; `setup-bun`'s implicit resolution is one more thing to know. Also from memory: Bun does not enforce `packageManager` itself (Corepack does not manage Bun), so the field constrains CI, not laptops.
2. **`.bun-version` file with `bun-version-file`.** Equivalent, one more file; Dependabot does not update it either.
3. **Keep literal pins in each workflow.** Status quo: four places to bump, and the branch already drifted from the lockfile writer.

Lockfile contract: the lockfile may be written by any Bun version a developer runs; CI's `bun install --frozen-lockfile` under the pinned version is the test that the pin can read it. Measured for this spec: Bun 1.3.14 (`bun install --frozen-lockfile --lockfile-only --ignore-scripts` on a copy of the manifests and lockfile) resolves 875 packages and leaves `bun.lock` byte-identical to the one written by 1.4.2. The pin moves to 1.4.2 anyway, so the writer and the reader agree.

### D5. Provenance and its replacement

> **Amended 2026-11-05 (see the [licensing and distribution feature doc](../features/licensing-and-distribution.md)).** The repository is public, so npm provenance is adopted: `publish` runs `npm publish <tarball> --provenance --access public` with `id-token: write`. The paragraph below records the constraint that held while the repository was private; the tarball and checksum steps after it still apply.

Not available: npm provenance requires a public source repository (GitHub changelog 2023-07-26) and the npm public registry flow; GitHub Packages' npm documentation does not mention provenance or attestations. `actions/attest` on a private repository requires GitHub Enterprise Cloud; `@actions/attest` documents `skipWrite` for private non-Enterprise repositories, which produces nothing a consumer can verify.

What replaces it, from strongest to weakest:

1. **Ship the verified bytes.** `verify` packs with `bun pm pack` (resolving `catalog:`), uploads the `.tgz`; `publish` runs `npm publish <tgz>`. There is no rebuild and no second pack between verification and publication. This is the actual fix for the `catalog:` defect too.
2. **Record the checksum.** `verify` prints `sha512` of the tarball to the job summary; `record` appends it, the tarball name and the run URL to the GitHub Release notes. A consumer compares with `npm view @niway/admin-kit@<version> dist.integrity`.
3. **Immutable releases** (if the toggle exists on this plan): once release-please publishes the release, the `v*` tag cannot move or be deleted while the release exists, and GitHub stores a release attestation (tag, commit, assets). This is the only tag protection reachable on the Free plan, and it protects after the fact, not before: it does not stop a stranger pushing `v9.9.9`; D1's actor gate does.

Strongest counter to this whole section: a checksum in release notes written by the same pipeline is not independent evidence. True; it detects registry tampering and mismatched uploads, not a compromised pipeline. That is the honest limit until the repository is public or on Enterprise.

### D6. Lowest-peers testing

Options:

1. **Candidate tier**: run on the release-please PR and on dispatch, advisory. Recommended. Strongest counter: a peer-compat break is found when releasing, not in the PR that caused it; with several merges per release the suspect list is longer. Mitigation: `workflow_dispatch` on any PR touching peer-facing code (the hub's risky-change list), and the release PR is red before the tag exists, so the cost is a fix and a push, not a patch release.
2. **Path-filtered PR workflow** (status quo on the branch). Runs on almost every PR (`packages/**`), a full build with a 12 GB heap each time, for a single owner with no branch protection: a status icon, billed.
3. **Matrix inside `validate.yml`.** Doubles the most-run job.
4. **In `release.yml` `verify`.** The strongest guarantee, but a failure there blocks a tag that already exists; the candidate tier catches the same thing one step earlier.

Mechanics stay as implemented: `scripts/lowest-peers.ts` rewrites the root catalog to the floor of each `^`, `~`, `>=` or exact range (anything else throws), `bun install` runs non-frozen (so transitive versions float too; the run proves "the lowest peers resolve and the suite passes", not a frozen graph), then build and test. It never commits the rewrite.

### D7. Pinning, Dependabot, permissions

- SHA pins with a version comment; Dependabot bumps both (GitHub changelog 2022-10-31). The invariant test rejects any `uses:` without a 40-hex SHA and a `# v` comment.
- Dependabot `bun` ecosystem: GA since 2025-02-13 for version updates, `bun.lock` text lockfile required (Bun 1.1.39 or later). Caveat, unverified: how Dependabot treats `catalog:` entries in the root `workspaces.catalog`. If the first weekly run opens no PR for a catalog package, that is the symptom; the fallback is manual `bun update` for catalog entries.
- Repository `default_workflow_permissions` is `write` today; set to read. Every workflow already declares `permissions: {}` at the top, so this is defense in depth, not the primary control.
- Repository Actions policy: allow GitHub-owned actions plus `oven-sh/setup-bun@*`, `googleapis/release-please-action@*`, `actions/create-github-app-token@*`; enable "Require actions to be pinned to a full-length commit SHA" (policy option since 2025-08-15, exposed as `sha_pinning_required` on this repository's API, currently `false`).

## Owner's manual settings checklist

Nothing below is configurable from code. Grouped by what the current plan allows. Status column reflects the API read on 2026-10-12.

### Works on the Free plan today

| #   | Setting                                                                                                                                                                                        | Where                                                                                       | Status now                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Actions spending limit non-zero, 75/90/100% alerts on (hub R3; without a payment method, exhausting the quota blocks the release job)                                                            | Org `niway-dev`, Billing and plans, Budgets and alerts                                      | Unknown (needs `admin:org`; not readable with the current token)                          |
| 2   | Default `GITHUB_TOKEN` permissions: Read repository contents and packages. Keep "Allow GitHub Actions to create and approve pull requests" off                                                     | Repo Settings, Actions, General, Workflow permissions                                        | `write`; approve PRs `false`                                                              |
| 3   | Allowed actions: "Allow `niway-dev` actions and select non-`niway-dev`": GitHub-owned, plus `oven-sh/setup-bun@*`, `googleapis/release-please-action@*`, `actions/create-github-app-token@*`; tick "Require actions to be pinned to a full-length commit SHA" | Repo Settings, Actions, General, Actions permissions                                        | `allowed_actions: all`, `sha_pinning_required: false`                                     |
| 4   | Dependency graph on; Dependabot alerts on; Dependabot security updates on (grouped by the existing `dependabot.yml`)                                                                             | Repo Settings, Advanced Security (or Code security)                                         | Alerts off (`vulnerability-alerts` 404), security updates `enabled: false`                |
| 5   | GitHub App `niway-release` (name free): create under the org, permissions Contents RW, Pull requests RW, Issues RW (labels); install on `admin-kit` only; store the client id as repository variable `RELEASE_APP_CLIENT_ID` and the private key as repository secret `RELEASE_APP_PRIVATE_KEY`; set repository variable `RELEASE_ACTOR` to `<app-slug>[bot]` | Org Settings, Developer settings, GitHub Apps; Repo Settings, Secrets and variables, Actions | No App, no secrets, no variables                                                          |
| 5b  | PAT fallback instead of 5: fine-grained PAT, this repository only, Contents RW, Pull requests RW, Issues RW, expiry at most one year, stored as repository secret `RELEASE_PLEASE_TOKEN`; `RELEASE_ACTOR` = owner login                                      | Personal settings, Developer settings; Repo Settings, Secrets                               | `RELEASE_PLEASE_TOKEN` does not exist anywhere                                            |
| 6   | Immutable releases: enable if the "Releases" section offers it on this plan (unverified)                                                                                                        | Repo Settings, General, Releases                                                            | Unknown                                                                                   |
| 7   | Delete the stale `production` environment once `release-please.yml` no longer references it (it holds nothing and cannot on this plan)                                                            | Repo Settings, Environments                                                                 | Exists, no secrets, no rules                                                              |
| 8   | Org two-factor requirement on                                                                                                                                                                  | Org Settings, Authentication security                                                       | `two_factor_requirement_enabled: false`                                                   |

### Needs GitHub Team (private repository)

| #   | Setting                                                                                                                                                  | Where                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 9   | Tag ruleset targeting `v*`: restrict creations, restrict updates, restrict deletions; bypass list: the release App only (release-please creates the tag through it). Under the PAT fallback the bypass actor is the owner, which also lets a laptop push the tag, so the ruleset adds less | Repo Settings, Rules, Rulesets, New tag ruleset |
| 10  | Branch ruleset on `main`: require a pull request, require status check `Validate ✅` only. Never require `Example 🧪` or `Lowest peers 🔻`: a check that does not report blocks the merge forever | Repo Settings, Rules, Rulesets             |
| 11  | Environment `release`: Deployment branches and tags, "Selected", tag pattern `v*`                                                                           | Repo Settings, Environments, `release`    |

### Needs GitHub Enterprise (private repository)

| #   | Setting                                                                                 | Where                                  |
| --- | --------------------------------------------------------------------------------------- | -------------------------------------- |
| 12  | Environment `release`: Required reviewers (one approval; the owner cannot be the sole reviewer with "prevent self-review" on, so leave that off or add a second account) | Repo Settings, Environments, `release` |
| 13  | Artifact attestations (`actions/attest`) for the tarball                                | workflow change, see ADR 0201 reopen   |

## Testing

Failures this change must survive, each with its owner test or check. The invariant tests live in `scripts/workflows.test.ts` and run inside `bun run verify`, so a workflow edit that breaks an invariant fails locally and in `Validate ✅` before it can run.

| Failure                                                                                   | Survives because                                                                                                                                                                            | Owner check                                                                                                                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A `v*` tag is pushed from a commit that is not on `main`                                  | `verify` runs `git merge-base --is-ancestor $GITHUB_SHA origin/main` and fails; `publish` needs `verify`                                                                                     | Invariant test: `release.yml` verify job contains the ancestor check (pending); manual drill once: push `v0.0.0-test` from a branch, expect red, delete the tag |
| A `v*` tag is pushed by a collaborator or a laptop, not by release-please                 | `verify` fails when `github.actor != vars.RELEASE_ACTOR` before checkout                                                                                                                      | Invariant test: the actor gate step exists and precedes checkout (pending); the first real release prints `github.actor` to confirm the App's name |
| A tag that does not match `packages/admin-kit/package.json` version                       | `verify` compares `v$VERSION` with `GITHUB_REF_NAME`                                                                                                                                         | Existing step; invariant test asserts it exists (pending)                                                                               |
| A publish job without verification                                                         | `publish` has `needs: verify`; `verify` runs `bun run verify`                                                                                                                                | Existing tests "makes the publishing job wait for a verify job", "has exactly one job holding packages: write"                          |
| A compromised dependency runs while the token can write packages                          | `publish` never runs `bun install` or repository code; `verify` installs with `--ignore-scripts` and holds `contents: read` only                                                           | Existing test "keeps packages: write away from the job that installs dependencies"; pending test: publish job `run:` steps are only `tar` and `npm publish` |
| The published manifest contains `catalog:` ranges                                         | The tarball is produced by `bun pm pack`, which resolves them; `npm publish <tgz>` ships it unchanged                                                                                        | Pending: a step in `verify` extracts `package/package.json` from the tarball and fails if it contains `catalog:` or `workspace:` in `dependencies` or `peerDependencies` |
| Lockfile drift between Bun versions (developer on 1.4.x, CI pinned lower or higher)       | CI installs with `--frozen-lockfile` under the single pinned version; a lockfile the pin cannot read fails `Validate ✅` on the PR that introduced it                                          | `bun install --frozen-lockfile` in every workflow (existing); pending invariant: no workflow passes `bun-version`, `packageManager` is `bun@x.y.z`; measured once: 1.3.14 reads the 1.4.2 lockfile unchanged |
| A path-filtered check is made required and never reports                                  | `Example 🧪` and `Lowest peers 🔻` headers say they must not be required; the checklist (#10) says only `Validate ✅` may be required                                                            | Documentation; cannot be tested from code. On the Free plan no check can be required at all                                            |
| An action's tag is moved to malicious code                                                | Every `uses:` is a 40-hex SHA; Dependabot proposes bumps with the new SHA and comment                                                                                                       | Existing test "pins every third-party action by full commit SHA with a version comment"; repository policy "require SHA pinning" (#3)   |
| release-please runs with the default token and its tag triggers nothing                   | `release-please.yml` passes the App token; the checklist installs the App                                                                                                                   | Pending: first push to `main` after setup produces a release PR (today every run fails with "Input required and not supplied: token") |
| `yaml` disappears from the hoisted tree and the invariant tests stop running              | `yaml` becomes a direct `devDependency`                                                                                                                                                      | Pending item 8                                                                                                                          |
| A workflow grants write at the top level                                                  | `permissions: {}` at workflow level everywhere                                                                                                                                              | Existing test "never grants write permissions at workflow level"                                                                        |

Manual drill, once, after the settings are applied and the branch is merged: push a `v0.0.0-drill` tag from a feature branch with the owner's laptop. Expected: `verify` fails on the actor gate within seconds, nothing is published, the tag is deleted by hand. Then merge a release PR and expect a green `verify`, `publish`, `record`, and a package version visible in GitHub Packages with a `dist.integrity` equal to the release notes.

## Acceptance criteria

- [ ] `bun run verify` green locally and in `Validate ✅` on the PR for this branch.
- [ ] `release.yml` ships the `bun pm pack` tarball; a test fails if the packed manifest contains `catalog:`.
- [ ] `release.yml` `verify` refuses a tag whose actor is not `vars.RELEASE_ACTOR`, or whose commit is not on `main`, or whose name differs from the package version.
- [ ] `release-please.yml` uses an App token (or the documented PAT fallback) and declares no environment.
- [ ] One Bun version in the repository (`packageManager`), none in workflows; invariant test in place.
- [ ] `lowest-peers.yml` runs only on `release-please--*` PRs and dispatch.
- [ ] `yaml` is a direct devDependency.
- [ ] The owner has worked through checklist items 1 to 8 and recorded the answers to open questions 1, 2 and 3 in this spec's change log.
- [ ] First real release: release PR opens, merge cuts `vX.Y.Z`, `verify`, `publish`, `record` green, package installable from GitHub Packages with npm and bun (`npm view` shows resolved peer ranges).

## Dependencies

- None on other tickets. The branch is based on `feature/niw2-301-ak-08-...`; the orchestrator pushes (the available token lacks the `workflow` scope).
- Owner action required before the first release can happen at all (checklist #5 or #5b).

## Sources and unverified claims

Read for this spec (fetched 2026-10-12):

- GitHub Docs, Deployments and environments reference: required reviewers and wait timers "only available for public repositories" on Free, Pro and Team; deployment branches and tags on private repositories need Pro or Team; the rule is matched against `GITHUB_REF`; "Users with GitHub Free plans can only configure environments for public repositories."
- GitHub Docs, Available rules for rulesets: tag rulesets can restrict creations, updates and deletions; bypass lists take roles, teams and GitHub Apps. Plan gating confirmed empirically: the rulesets and branch-protection API return 403 "Upgrade to GitHub Pro or make this repository public" for this repository.
- GitHub changelog 2025-10-28, Immutable releases GA; GitHub Docs concept page: tag locked while the release exists, assets locked, notes editable, release attestation generated. Plan availability not stated.
- GitHub Docs, Artifact attestations; `@actions/attest` README: private repositories need Enterprise Cloud, `skipWrite` otherwise.
- npm Docs, Generating provenance statements; GitHub changelog 2023-07-26: provenance requires a public source repository. GitHub Docs, Working with the npm registry: no mention of provenance.
- `googleapis/release-please-action` README: `GITHUB_TOKEN`-created resources do not trigger workflows; `token` input; permissions `contents`, `issues`, `pull-requests`.
- `actions/create-github-app-token` README: inputs, one-hour token, `permission-*` scoping, revoke in `post`.
- GitHub Docs, Dependabot supported ecosystems; changelog 2025-02-13: `bun` GA, `bun.lock` only, Bun 1.1.39 or later. Changelog 2022-10-31: Dependabot updates version comments next to SHAs.
- GitHub changelog 2025-08-15: Actions policy can require SHA pinning.
- `oven-sh/setup-bun` README: default resolution `packageManager`, then `engines.bun`, then `latest`.
- Owner's hub: `monorepos/release-gated-verification.md` (R1 to R8, tiers), `monorepos/pr-checks.md` (path filters and required checks), `conventions/ci-cd-pipeline-strategy.md`, `monorepos/ci-runner-cost.md`, `monorepos/release-please-playbook.md` (token step), `conventions/design-workflow.md`, `conventions/adr-pattern.md`.

Measured for this spec:

- Repository API: org plan `free`, private, one collaborator (admin), `default_workflow_permissions: write`, `sha_pinning_required: false`, `allowed_actions: all`, Dependabot alerts 404, automated security fixes disabled, environment `production` with no rules and no secrets, no repository secrets, no tags, no releases, 2FA requirement off.
- release-please: four runs on `main`, all failed, `Input required and not supplied: token`.
- `npm pack` vs `bun pm pack` of `packages/admin-kit` on this branch: npm keeps `"zod": "catalog:"` and `catalog:` peers; bun resolves them to `^4.5.4`, `^1.7.7`, `^19.0.0`.
- Bun 1.3.14 `bun install --frozen-lockfile --lockfile-only --ignore-scripts` on a copy of the manifests and the 1.4.2 lockfile: success, 875 packages, lockfile unchanged.
- `bun audit` on the branch: 1 moderate.

From memory, not verified:

- `github.actor` for a push made with a GitHub App installation token is `<app-slug>[bot]`.
- GitHub Team pricing of about $4 per seat per month.
- Bun does not enforce the `packageManager` field.
- Dependabot's handling of `catalog:` entries in `workspaces.catalog`.

## Change log

| Date       | Change                     | Approved by |
| ---------- | -------------------------- | ----------- |
| 2026-10-12 | Proposed spec and ADRs 0201 to 0203 | pending     |
