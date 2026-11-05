# ADR 0901: The kit is public: AGPL-3.0-only on public npm

- **Status:** Proposed
- **Date:** 2026-11-05
- **Supersedes / Superseded by / Amends:** supersedes the "never publish to public npm" rule in `AGENTS.md` and the README's "private for now"
- **Implementation:** none (design only; spec `docs/specs/NIW2-656-ak-19-go-public.md`)

## Context

The kit was started private with a working name, published to GitHub Packages, and guarded against an
accidental public publish by a rule, a test and `publishConfig`. Its first consumer is Kaipu, a public
monorepo under AGPL-3.0-only, which would otherwise need a registry token in CI and on every machine.
The owner asked whether a public monorepo depending on a private kit is a problem and decided the
kit goes public (2026-11-05).

## Decision

1. `@niway/admin-kit` is published to public npm with provenance, from the packed tarball, by the
   release identity NIW2-305 chooses.
2. The repository is public under AGPL-3.0-only.
3. The three guards are flipped in the same change, and the test now guards the opposite direction.
4. A secret scan of the full history and a review of the audit findings precede the visibility flip.

## Alternatives rejected

- **Stay private and give Kaipu a read token:** a token in a public repository's CI and in every
  contributor's `.npmrc`, for a package whose license already allows redistribution.
- **A dual license or a non-AGPL license for the kit:** a different decision; nothing today asks for
  it, and Kaipu's own license is AGPL.

## Consequences

- The name and the scope become public; renaming later is a deprecation, not a rename.
- Issues and PRs are visible; the handoff and audit documents are visible too (reviewed before the
  flip).
- Provenance becomes possible, which NIW2-305 wanted and could not have while private.

## Non-goals

- A contributor program, a CLA, or a website.

## What would reopen this

- A commercial license question for the kit, or a consumer that cannot use AGPL code.
