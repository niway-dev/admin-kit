---
title: Licensing and distribution
description: Apache-2.0 license, public repository, public npm with provenance, trademark policy.
lastVerified: 2027-01-01
paths:
  - LICENSE
  - SECURITY.md
  - TRADEMARKS.md
  - CONTRIBUTING.md
  - packages/admin-kit
  - packages/convex
  - .github/workflows/release.yml
  - .github/workflows/deploy-docs.yml
  - apps/documentation/wrangler.jsonc
  - skills/admin-kit
---

## What it does

`niway-admin-kit`, and `niway-admin-kit-convex` (the kit as a Convex component), are open source
under Apache-2.0 and install from public npm with no registry token. The repository is public, so anyone can read the source, fork it and send pull requests. The
name "Admin Kit" and the `@niway` scope stay with Niway under a trademark policy. The documentation
is a static site for https://admin-kit.niway.dev, which people and coding agents read to install the
kit.

## How it works

1. The repository root `LICENSE` is the unmodified Apache-2.0 text, so GitHub detects it as
   `apache-2.0`. The `license` field of the root and published `package.json` says `Apache-2.0`.
2. `packages/admin-kit/tsdown.config.ts` copies `LICENSE` into the package on every build, because
   Apache-2.0 section 4(a) requires the license text with every copy. There is no `NOTICE` file.
3. Both packages share one version and one `v*` tag. The single `publish` job of
   `.github/workflows/release.yml`, the only one with OIDC access, publishes the two tarballs that
   `bun pm pack` produced to public npm with provenance, `niway-admin-kit` first because the other
   depends on it. No matrix. The pipeline itself is in
   `docs/adr/0201-release-pipeline-verify-then-publish.md`; why one version, in
   [convex-component.md](convex-component.md).
4. `SECURITY.md` routes vulnerability reports to GitHub private vulnerability reporting.
   `TRADEMARKS.md` says what the names allow. `CONTRIBUTING.md` says contributions are licensed under
   Apache-2.0 by section 5, with no CLA.

## Contracts

- **Public registry only:** `publishConfig` is `access: public` with `provenance: true`, and
  `exports.test.ts` and `scripts/workflows.test.ts` fail if anything references GitHub Packages.
- **License text in the tarball:** the build copies `LICENSE` into `packages/admin-kit`, so the
  published tarball carries the Apache-2.0 text. No test requires the file, only allows it. The
  Convex build copies it too, and `packages/convex/src/exports.test.ts` requires it.
- **One release, both packages:** `scripts/workflows.test.ts` fails unless both versions match the
  tag. A version cannot be republished, so if the second publish fails, release the next patch.

## Decisions

- **CI publishes through npm trusted publishing, with no stored npm token:** the `publish` job of
  `release.yml` proves with a GitHub OIDC token that it is that workflow in the `release`
  environment, on Node 24 (npm 11.5.1+). The token route failed three times with a 404 on the
  upload and then asked for a one-time password; making it work needed a token that bypasses 2FA,
  which the owner uses in no other flow. npm only trusts a publisher for a package that already
  exists, so the very first version of each package is published once by hand with 2FA, and each
  needs its own trusted publisher entry. _Rejected:_ a 2FA-bypass
  granular token kept as `NPM_TOKEN`.
- **Apache-2.0, not AGPL-3.0-only:** Rumik (`niway-dev/rumik-workspace`, an MIT open-source core) will
  consume `niway-admin-kit`, and an MIT core importing an AGPL library passes the AGPL obligations
  to every Rumik self-hoster. The old reason for AGPL, that Kaipu is AGPL, does not require it: an
  AGPL app can use an Apache-2.0 library. Apache-2.0 over MIT because it has an explicit patent grant
  and its section 5 licenses inbound contributions under the same license, so no CLA is needed
  (wachiman retired its CLA for this reason). The relicense is free now because every commit is by
  the owner, T3 Code or dependabot. _Rejected:_ MIT (no patent grant, no inbound-contribution
  clause); keeping AGPL (many companies ban AGPL dependencies, and wachiman's own dependency rule
  bans it). _Reopen when:_ an outside contributor's code lands (relicensing would then need their
  consent), or a hosted closed fork becomes a real threat.
- **Public repository and public npm with provenance, from the packed tarball:** Kaipu, a public
  monorepo, would otherwise need a registry token in its CI and in every contributor's `.npmrc`, for a
  package whose license already allows redistribution; provenance also needs a public repository. The
  three guards that stopped an accidental public publish (the `AGENTS.md` rule, the `exports.test.ts`
  assertion, `publishConfig.registry`) were flipped on purpose in one change, and the test now
  guards the opposite direction. _Rejected:_ staying private and giving Kaipu a read token.
  _Reopen when:_ a consumer needs a private registry, or a commercial-license question arises for
  the kit.
- **Secret scan and audit review before the visibility flip:** going public is irreversible for git
  history, so a full-history gitleaks run precedes it, and the finished audit and handoff plans were
  deleted from the tree (they held internal-only details: a key filename, a private artifact link, a
  design project id and a dev-database login). Deleting a file does not remove it from history, and
  history is not rewritten. _Rejected:_ rewriting history, for details that are not secrets.
  _Reopen when:_ a scan finds a live secret.
- **A trademark policy is the mitigation for "anyone can fork and sell it":** the Apache-2.0 trademark
  clause (section 6) grants no right to the names, and `TRADEMARKS.md` says forks must rename.
  _Rejected:_ a copyleft license as the defence, which costs adoption. _Reopen when:_ a confusing
  fork or hosted clone appears.
- **The published name is `niway-admin-kit`, without a scope:** renaming after publication is a
  deprecation, not a rename. The installed command is `admin-kit`, but the docs always run it as
  `bunx niway-admin-kit`: nobody has registered `admin-kit` on npm, so running that name outside a
  project with the kit would execute whatever someone publishes there. _Reopen when:_ we own
  `admin-kit` on npm.
- **The docs deploy from `main`, separately from npm releases:** `deploy-docs.yml` publishes
  `apps/documentation` to Cloudflare Workers static assets when a change there merges, so a docs fix
  does not wait for a release. The pages can describe a change before the release that ships it.
  _Rejected:_ deploying on release tags. _Reopen when:_ that gap misleads a consumer.
- **Agents install from one page, and the skill only points to it:** `/agents/` holds the steps and
  the checks; `skills/admin-kit` and the package README link to it, so installed copies of the skill
  do not go stale. _Rejected:_ the steps inside the skill.

## Gotchas

- Legacy specs `docs/specs/NIW2-246…250` still say AGPL-3.0-only and private; they are historical
  and are left as they are.
