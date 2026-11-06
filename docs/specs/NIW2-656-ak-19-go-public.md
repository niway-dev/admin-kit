# NIW2-656: AK-19 Go public: AGPL-3.0 repository and `@niway/admin-kit` on public npm

> **Proposed spec, not approved.** Design only.
> Path: `docs/specs/NIW2-656-ak-19-go-public.md` · Linear: https://linear.app/niway/issue/NIW2-656 ·
> Epic: NIW2-245 (Admin Kit v0.1) · ADR: `docs/adr/0901` (Proposed; NIW2-656 owns the 0901+ range)

## One-minute block

**Summary.** The kit is private and publishes to GitHub Packages, which means every consumer
(starting with Kaipu, a public AGPL-3.0-only monorepo) needs a read token in CI and in every
developer's `.npmrc`. The owner decided (2026-11-05) that the kit is public: same license as Kaipu,
published to public npm, repository public. Three guards in the repository exist precisely to stop an
accidental public publish and must be flipped on purpose in one change: the rule in `AGENTS.md`, the
`exports.test.ts` assertion that fails on a public-npm workflow, and `publishConfig.registry`.

| #   | Decision                                                                                                                                                                                                                                                                      | Why                                                                                           | ADR                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------- |
| D1  | `@niway/admin-kit` publishes to public npm with provenance; `publishConfig.registry` is removed; the GitHub Packages registry is not used.                                                                                                                                    | A public consumer cannot depend on a private registry; provenance needs a public repository.  | [0901](../adr/0901-the-kit-is-public.md) |
| D2  | The repository becomes public under AGPL-3.0-only (already the `LICENSE`).                                                                                                                                                                                                    | Same license as Kaipu; the two can reference each other without a license conflict.           | in 0901                                  |
| D3  | `AGENTS.md`, `exports.test.ts` and the getting-started docs are updated in the same PR that flips the registry; the test now asserts the opposite (no GitHub Packages registry anywhere).                                                                                     | The guards were right while private; a stale guard that blocks the intended publish is worse. | in 0901                                  |
| D4  | The release workflow change is coordinated with NIW2-305 (release hardening): publish the `bun pm pack` tarball with `npm publish --provenance --access public`, through the release identity NIW2-305 decides.                                                               | NIW2-305 already found that publishing from the package directory ships `catalog:` ranges.    | none                                     |
| D5  | Before the first public publish: no secret in history (`gitleaks` run), the audit findings file (`docs/plans/NIW2-347-audit-findings.md`) is reviewed for anything that should not be public, and the `0.0.x` versions stay 0.x (no `BREAKING CHANGE` footer bumping to 1.0). | Going public is irreversible for history.                                                     | none                                     |

**Open questions:**

1. Keep the working name `admin-kit` and the scope `@niway`? _Recommend: yes for 0.x; renaming is a separate decision._
2. Who runs the secret scan and the history review? _Recommend: an agent runs `gitleaks` and lists findings; the owner reviews and flips the visibility in GitHub._

**Out of scope.** Marketing, a website, a changelog policy beyond release-please; a CLA (Kaipu's
licensing ticket NIW2-569 covers that family of questions).

## Acceptance criteria

- [ ] `bun add @niway/admin-kit` installs from public npm in a clean project.
- [ ] `npm view @niway/admin-kit` shows provenance.
- [ ] The GitHub Packages registry host appears nowhere in the repository; `exports.test.ts` enforces it.
- [ ] `exports.test.ts` passes and asserts the public registry.
- [ ] `gitleaks` on full history reports nothing, or every finding was rotated before the flip.
- [ ] The repository visibility is public (owner action).

## Dependencies

- NIW2-305 for the release identity and the tarball publish. The owner flips visibility.
