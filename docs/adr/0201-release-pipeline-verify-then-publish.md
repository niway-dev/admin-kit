# ADR 0201: Release pipeline is verify-then-publish with a code-level tag-origin gate

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** amended 2026-11-05 by the [licensing and distribution feature doc](../features/licensing-and-distribution.md) (the kit is public): the publish target is public npm with provenance, not GitHub Packages. Where the text below still describes GitHub Packages, the Decision section's amendment note wins.
- **Implementation:** done in `.github/workflows/release.yml`: actor gate before checkout, ancestry and version checks, `bun pm pack` tarball hand-off with its `sha512` as a job output, a single `publish` job holding `id-token: write`, and the `record` job. `scripts/workflows.test.ts` encodes each invariant.
- **Follow-up (2027-01-01):** a second published package, `niway-admin-kit-convex`, was added (the "second published package" signal under _Reopen when_). No matrix was needed: the same single OIDC `publish` job ships both tarballs from one `v*` tag, the kit first. Current behaviour is recorded in the [licensing and distribution feature doc](../features/licensing-and-distribution.md).
- **Numbering:** ADRs start at 0201 in this repository because other agents create ADRs in parallel on other branches; `docs/adr/` was created by this spec.

## Context

`@niway/admin-kit` was published privately to GitHub Packages when release-please pushed a `v*` tag (now it goes to public npm; see the amendment in the Decision section). The audited workflow ran one job with `packages: write` on any `v*` tag push, installed dependencies (running their lifecycle scripts) while holding that token, and published from the package directory with `npm publish`.

Three constraints shape the fix:

1. The owner's rule R1 (hub, `monorepos/release-gated-verification.md`): a workflow that publishes never runs its publish step without a verification job on the same SHA in front of it.
2. The organization is on the GitHub Free plan and the repository is private. Tag rulesets, branch protection and deployment tag patterns need GitHub Team; required reviewers on an environment need Enterprise. Confirmed by the API (`Upgrade to GitHub Pro or make this repository public`). Every platform-side tag protection the audit recommended is unavailable.
3. `npm pack` keeps `catalog:` ranges in the published `package.json`; only `bun pm pack` resolves them (reproduced on the branch). Publishing from the directory would have shipped an uninstallable package.

## Decision

`release.yml` has three jobs, in this order, enforced by `needs:`:

1. **`verify`** (`contents: read`): fails before checkout unless `github.actor` equals the repository variable `RELEASE_ACTOR` (the release automation's identity, ADR 0202). Checks out with full history, fails unless the tagged commit is an ancestor of `origin/main`, installs with `bun install --frozen-lockfile --ignore-scripts`, runs `bun run verify`, fails unless the tag equals `v<packages/admin-kit version>`, packs with `bun pm pack`, fails if the packed manifest still contains `catalog:` or `workspace:` in `dependencies` or `peerDependencies`, prints the tarball's `sha512`, uploads the tarball as the job artifact (retention 1 day).
2. **`publish`** (`contents: read`, `id-token: write`, `environment: release`): downloads the tarball, lists it, runs `npm publish <tarball> --provenance --access public` against `registry.npmjs.org`. No checkout, no `bun install`, no repository code, no rebuild.
3. **`record`** (`contents: write`): appends an "Integrity" section (tarball name, `sha512`, run URL) to the GitHub Release notes. No `packages` permission, no install.

`permissions: {}` at workflow level. Exactly one job holds `id-token: write`, and that job installs nothing.

**Amendment (2026-11-05, decided in the [licensing and distribution feature doc](../features/licensing-and-distribution.md)):** the repository becomes public, so the publish step targets public npm and signs a provenance statement. The original text said provenance was impossible while private; that condition is gone. `NPM_TOKEN` (environment `release`) authenticates the first release; trusted publishing replaces it once the package exists on npm. `environment: release` stays declared: it does nothing on the current plan and the workflow header says so; it becomes a real gate (deployment tag pattern `v*`, later required reviewers) the day the plan allows it, without a workflow change.

`scripts/workflows.test.ts` encodes these invariants and runs inside `bun run verify`.

## Alternatives rejected

- **Environment with required reviewers as the gate** (the audit's recommendation): unavailable on Free and Team for private repositories; would have been a comment, not a control.
- **Tag ruleset `v*` as the gate**: needs GitHub Team; listed in the owner's checklist as a plan-gated addition, not relied upon.
- **One job that verifies and publishes**: the token that can write packages is present while dependency scripts and the build run.
- **Rebuild in `publish`**: what was verified and what ships would differ by one build; also reintroduces the install.
- **`npm publish` from the directory**: ships `catalog:` ranges.
- **Artifact attestations** (`actions/attest`): not needed once npm provenance is in place; private repositories needed Enterprise Cloud. npm provenance was rejected while the repository was private and is adopted by the public-repository decision in the [licensing and distribution feature doc](../features/licensing-and-distribution.md).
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
- Publishing to any registry other than public npm.
- Attesting anything beyond npm's own provenance statement.

## Reopen when

- The organization moves to Team or Enterprise: add the tag ruleset and the environment rules from the checklist.
- A second publish target or a second published package appears (the single `id-token: write` job invariant would need a matrix).
- `github.actor` for App-pushed tags turns out not to be `<app-slug>[bot]` in the first real run: the actor gate needs a different signal (for example the tag's tagger or the release's author via the API).
