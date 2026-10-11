# Contributing

This repository is private. These are the rules for working in it.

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
- Reference the Linear issue in the PR body (`Refs NIW2-<n>`).

## Releases

Merging to `main` only updates the rolling release-please PR. Merging **that** PR cuts the tag, and the tag publishes `@niway/admin-kit` to GitHub Packages. Nothing is ever published to public npm.

## Adding an export

A new subpath of `@niway/admin-kit` needs a `src/<name>.ts` re-export in `packages/admin-kit`, a tsdown entry, an `exports` entry and a README row. `exports.test.ts` imports every subpath by its package specifier.
