# ADR 0201: Release pipeline is verify-then-publish with a code-level tag-origin gate

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** partial. `.github/workflows/release.yml` on branch `feature/niw2-305-ak-11-release-pipeline-and-supply-chain-hardening` has the verify/publish split, `needs: verify`, the ancestry and version checks and the single `packages: write` job. The actor gate, the tarball hand-off, the `record` job and the honest header are pending (spec NIW2-305, "Repository state").
- **Numbering:** ADRs start at 0201 in this repository because other agents create ADRs in parallel on other branches; `docs/adr/` was created by this spec.

## Context

`@niway/admin-kit` publishes privately to GitHub Packages when release-please pushes a `v*` tag. The audited workflow ran one job with `packages: write` on any `v*` tag push, installed dependencies (running their lifecycle scripts) while holding that token, and published from the package directory with `npm publish`.

Three constraints shape the fix:

1. The owner's rule R1 (hub, `monorepos/release-gated-verification.md`): a workflow that publishes never runs its publish step without a verification job on the same SHA in front of it.
2. The organization is on the GitHub Free plan and the repository is private. Tag rulesets, branch protection and deployment tag patterns need GitHub Team; required reviewers on an environment need Enterprise. Confirmed by the API (`Upgrade to GitHub Pro or make this repository public`). Every platform-side tag protection the audit recommended is unavailable.
3. `npm pack` keeps `catalog:` ranges in the published `package.json`; only `bun pm pack` resolves them (reproduced on the branch). Publishing from the directory would have shipped an uninstallable package.

## Decision

`release.yml` has three jobs, in this order, enforced by `needs:`:

1. **`verify`** (`contents: read`): fails before checkout unless `github.actor` equals the repository variable `RELEASE_ACTOR` (the release automation's identity, ADR 0202). Checks out with full history, fails unless the tagged commit is an ancestor of `origin/main`, installs with `bun install --frozen-lockfile --ignore-scripts`, runs `bun run verify`, fails unless the tag equals `v<packages/admin-kit version>`, packs with `bun pm pack`, fails if the packed manifest still contains `catalog:` or `workspace:` in `dependencies` or `peerDependencies`, prints the tarball's `sha512`, uploads the tarball as the job artifact (retention 1 day).
2. **`publish`** (`contents: read`, `packages: write`, `environment: release`): downloads the tarball, lists it, runs `npm publish <tarball>` against `npm.pkg.github.com`. No `bun install`, no repository code, no rebuild.
3. **`record`** (`contents: write`): appends an "Integrity" section (tarball name, `sha512`, run URL) to the GitHub Release notes. No `packages` permission, no install.

`permissions: {}` at workflow level. Exactly one job holds `packages: write`, and that job installs nothing. `environment: release` stays declared: it does nothing on the current plan and the workflow header says so; it becomes a real gate (deployment tag pattern `v*`, later required reviewers) the day the plan allows it, without a workflow change.

`scripts/workflows.test.ts` encodes these invariants and runs inside `bun run verify`.

## Alternatives rejected

- **Environment with required reviewers as the gate** (the audit's recommendation): unavailable on Free and Team for private repositories; would have been a comment, not a control.
- **Tag ruleset `v*` as the gate**: needs GitHub Team; listed in the owner's checklist as a plan-gated addition, not relied upon.
- **One job that verifies and publishes**: the token that can write packages is present while dependency scripts and the build run.
- **Rebuild in `publish`**: what was verified and what ships would differ by one build; also reintroduces the install.
- **`npm publish` from the directory**: ships `catalog:` ranges.
- **npm provenance**: requires a public source repository and the npm public registry flow; GitHub Packages' npm registry documents neither. **Artifact attestations** (`actions/attest`): private repositories need Enterprise Cloud.
- **Renaming the environment to `production`**: release-please's job declared `production` for its secret; a protection rule on a shared environment would stall every push to `main`. ADR 0202 removes that declaration, but `release` still names what is protected.

## Consequences

- A tag pushed by anyone but the release identity, from any commit not on `main`, or with a name that does not match the package version, fails in `verify` within seconds and publishes nothing.
- The bytes published are the bytes verified. The `sha512` in the release notes lets a consumer compare with `npm view @niway/admin-kit@<v> dist.integrity`.
- The checksum is written by the same pipeline it attests; it detects registry tampering and mismatched uploads, not a compromised pipeline. That limit is accepted until the repository is public or on Enterprise.
- Three billed jobs per release instead of one (each job bills a whole minute minimum). Releases are rare; accepted.
- The `release` environment is declared but inert; a reader who skims the workflow could over-trust it. Mitigated by the header and the spec, not removed.
- Under the PAT fallback of ADR 0202, the actor gate only excludes other collaborators, not the owner's own laptop.

## Non-goals

- Protecting `main` itself (branch protection is plan-gated and out of this ticket).
- Signing tags or commits.
- Publishing to any registry other than GitHub Packages.
- Attesting the build with Sigstore.

## Reopen when

- The repository becomes public, or the organization moves to Team or Enterprise: add the tag ruleset and the environment rules from the checklist, and re-evaluate `actions/attest` and npm provenance.
- GitHub Packages' npm registry documents provenance or attestation support.
- A second publish target or a second published package appears (the single `packages: write` job invariant would need a matrix).
- `github.actor` for App-pushed tags turns out not to be `<app-slug>[bot]` in the first real run: the actor gate needs a different signal (for example the tag's tagger or the release's author via the API).
