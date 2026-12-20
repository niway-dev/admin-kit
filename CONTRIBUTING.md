# Contributing

Admin Kit (`@niway/admin-kit`) is maintained by Cristian Sotomayor ([@csdev19](https://github.com/csdev19)) and
published by Niway (Niway S.A.C.) under the [Apache License, Version 2.0](LICENSE) (`Apache-2.0`). It is a
small project handled on a best-effort basis, with no response-time promise.

## Pull requests are welcome

Outside pull requests are accepted. There is no agreement to sign and no checkbox to tick before one is
reviewed; see [the license of your contribution](#license-of-your-contribution) below.

- Bugs, questions and ideas: open a [GitHub issue](https://github.com/niway-dev/admin-kit/issues).
- Security reports: use GitHub's private vulnerability reporting, never a public issue. See
  [SECURITY.md](SECURITY.md).
- Open an issue first for anything beyond a typo or a documentation fix, so nobody writes a change the
  project will not take.
- Before a structural change, read [`docs/features/`](docs/features/) and the legacy
  [`docs/adr/`](docs/adr/). A change that contradicts a recorded decision rewrites that decision in
  place and says why.

## License of your contribution

There is no contributor license agreement, and none is needed. Apache-2.0 section 5 settles it:

> Unless You explicitly state otherwise, any Contribution intentionally submitted for inclusion in
> the Work by You to the Licensor shall be under the terms and conditions of this License, without
> any additional terms or conditions.

So opening a pull request licenses that contribution under Apache-2.0, the same license the project
ships under. You keep the copyright to your work, and the patent grant in section 3 travels with it.

- **Nothing to sign.** No CLA, no DCO sign-off, no checkbox.
- **If you work for someone else**, make sure you have the right to submit the code before you open the
  pull request. Some employment contracts assign what you write; section 5 does not fix that for you.
- **If part of the change is not yours** (code from another project, or generated from a source with its
  own terms), say so in the pull request and name its license, so it can be checked for compatibility
  with Apache-2.0.

The names "Admin Kit" and "Niway" are covered by [TRADEMARKS.md](TRADEMARKS.md), not by the license.

## Working in the repository

## Setup

```bash
bun install
bun run dev      # playground on http://localhost:3000
bun run docs     # documentation site
```

Bun is required: the workspace catalog is not understood by npm or pnpm.

## Before opening a pull request

```bash
bun run verify
```

It runs lint, a format check, the build, type checks and the tests, exactly as CI does. Run `bun run check` to fix lint and formatting.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`). The subject drives release-please; `lefthook` rejects a malformed one.
- One logical change per commit. PR titles follow the same format.
- Maintainers reference the Linear issue in the PR body (`Refs NIW2-<n>`); outside contributors need not.

## Releases

Merging to `main` only updates the rolling release-please PR. Merging **that** PR cuts the tag, and the tag publishes `@niway/admin-kit` to public npm, with provenance.

## Adding an export

A new subpath of `@niway/admin-kit` needs a `src/<name>.ts` re-export in `packages/admin-kit`, a tsdown entry, an `exports` entry and a README row. `exports.test.ts` imports every subpath by its package specifier.
