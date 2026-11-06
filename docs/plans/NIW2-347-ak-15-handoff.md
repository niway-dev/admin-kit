# NIW2-347 (AK-15) handoff: audit, ticket stack and pending decisions

Working document. It records the state of the Admin Kit work done on 2026-10-11 and 2026-10-12, so that nothing is lost between sessions. The PR that ships the last ticket listed here deletes this file; git keeps it.

The full audit findings, with evidence and recommended fixes, are in [NIW2-347-audit-findings.md](./NIW2-347-audit-findings.md). Audit map page: https://claude.ai/artifact/ToqwAjijyKYDEFyzfrx7H8 (private to the owner).

## One-minute block

**Summary.** The admin panel was redesigned to the Niway direction and gained an early-access section (NIW2-300). A consumer example app now installs the packed kit like an outside developer would (NIW2-301). Four audits (security code review, security scan, database analysis, the consumer example build) found no critical or high issues, five medium ones, and gaps in the release pipeline and the data model. Each finding now belongs to a ticket (NIW2-303 to NIW2-308), each ticket has a branch named by Linear, and each has a spec in Spec Review. Some tickets are partially implemented; none is merged.

**What needs the owner, in order:**

1. Unblock pushing workflow changes: run `ssh-add --apple-use-keychain ~/.ssh/id_ed25519_github_csdev` or `gh auth refresh -h github.com -s workflow`. NIW2-305 and NIW2-307 exist only as local branches until then.
2. Answer the open questions below (one list, every spec).
3. Decide the GitHub plan question (Free vs Team) and apply the free settings in the checklist.
4. Review the specs and move them from Spec Review to Ready.
5. Look at the redesigned panel in a browser: nobody has.

**Out of scope here.** This document decides nothing. Each decision lives in its ticket's spec and ADRs.

## Ticket stack

All tickets are children of NIW2-245. Branch names are the ones Linear generates, so Linear links branches and PRs automatically.

```
main
 └─ #4  NIW2-248 AK-03 early access              (draft; main merged in, CI memory fix applied)
     └─ #9  NIW2-300 AK-07 panel redesign         (draft)
         └─ #10 NIW2-301 AK-08 consumer example   (draft)
             ├─ #12 NIW2-303 AK-09 security          (draft, partial)
             ├─ #13 NIW2-304 AK-10 data integrity    (draft, partial)
             ├─ #11 NIW2-306 AK-12 checklist + URL guard (draft, done)
             ├─ #14 NIW2-308 AK-14 data model        (draft, design only)
             ├─ —   NIW2-305 AK-11 release hardening (local branch only)
             └─ —   NIW2-307 AK-13 CLI wiring + CLI security (local branch only)
```

| Ticket                               | Branch                                                                          | PR                | Code state                                                                                                   | Spec                                                              | ADRs                 |
| ------------------------------------ | ------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | -------------------- |
| NIW2-300 AK-07 panel redesign        | `feature/niw2-300-ak-07-niway-admin-panel-redesign-early-access-admin-screen`   | #9                | done, not seen in a browser                                                                                  | `docs/specs/NIW2-300-ak-07-niway-admin-panel.md` (retroactive)    | 0401                 |
| NIW2-301 AK-08 consumer example      | `feature/niw2-301-ak-08-consumer-example-app-installed-from-the-packed-kit`     | #10               | done, wired by hand                                                                                          | `docs/specs/NIW2-301-ak-08-consumer-example.md` (retroactive)     | 0402                 |
| NIW2-303 AK-09 security              | `feature/niw2-303-ak-09-security-email-trust-and-public-endpoint-hardening`     | #12               | partial: I2, S1, S2, S3, I1, S7 done; S4 code, S8, S9, S10, S12, I3, the D12 warning pending                 | `docs/specs/NIW2-303-ak-09-security-email-trust.md`               | 0001, 0002, 0003     |
| NIW2-304 AK-10 data integrity        | `feature/niw2-304-ak-10-data-layer-integrity-indexes-prisma-output-fk-defaults` | #13               | partial: one WIP commit; `index` option on references, upgrade and query-plan tests, Prisma docs row pending | `docs/specs/NIW2-304-ak-10-data-layer-integrity.md`               | 0101, 0102           |
| NIW2-305 AK-11 release hardening     | `feature/niw2-305-ak-11-release-pipeline-and-supply-chain-hardening`            | none (not pushed) | two commits; the spec changes the design (see blockers)                                                      | `docs/specs/NIW2-305-ak-11-release-hardening.md`                  | 0201, 0202, 0203     |
| NIW2-306 AK-12 checklist + URL guard | `feature/niw2-306-ak-12-production-checklist-docs-admin-panel-url-guard`        | #11               | done                                                                                                         | `docs/specs/NIW2-306-ak-12-production-checklist.md` (retroactive) | none                 |
| NIW2-307 AK-13 CLI wiring + security | `feature/niw2-307-ak-13-wire-the-consumer-example-with-the-real-cli-cli`        | none (not pushed) | two CLI fixes + one WIP wiring commit, not verified as a whole                                               | `docs/specs/NIW2-307-ak-13-cli-wiring-and-security.md`            | 0301, 0302           |
| NIW2-308 AK-14 data model            | `feature/niw2-308-ak-14-data-model-own-namespace-any-subject-host-methods`      | #14               | design only                                                                                                  | `docs/specs/NIW2-308-ak-14-data-model.md`                         | 0501–0505 (Proposed) |

ADR numbering: each ticket got its own range so parallel branches never collide (0001+ NIW2-303, 0101+ NIW2-304, 0201+ NIW2-305, 0301+ NIW2-307, 0401+ NIW2-300/301, 0501+ NIW2-308). Older specs cite an "ADR-0010" that is not stored in this repository.

Superseded PRs: #6, #7, #8 were closed in favour of #9, #10, #11 when the branches were renamed to the Linear names. Their old remote branches (`feature/niway-admin-panel-ui`, `feature/example-tanstack-start`, `docs/production-checklist`) still exist and can be deleted.

Every branch is merged up to date with the one below it as of 2026-10-12 (merges, no rebases, no force pushes).

## Blockers

| Blocker                                                                                                                            | Effect                                                                                                                                                                                         | Fix                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| The `gh` token lacks the `workflow` scope and the SSH key `id_ed25519_github_csdev` is not loaded (passphrase not in the keychain) | Any push that adds or changes `.github/workflows/*` is rejected; NIW2-305 and NIW2-307 cannot be pushed. Other branches were pushed over HTTPS with the `gh` credential of `csdev19`.          | `ssh-add --apple-use-keychain ~/.ssh/id_ed25519_github_csdev` or `gh auth refresh -h github.com -s workflow` |
| The `niway-dev` organization is on GitHub Free and the repository is private                                                       | Environment required reviewers (Enterprise only for private repos), tag rulesets, branch protection and required checks are unavailable. The `environment: release` gate on NIW2-305 is inert. | Owner decision: stay on Free with code-level gates (NIW2-305 D1) or move to Team.                            |
| `RELEASE_PLEASE_TOKEN` never existed; release-please failed on every push to `main`                                                | No release PR, tag, release or package has ever been produced.                                                                                                                                 | NIW2-305 D2: a GitHub App (recommended) or a fine-grained PAT stored as a repository secret.                 |
| `npm publish` from the package directory ships `catalog:` ranges                                                                   | The first release would be uninstallable.                                                                                                                                                      | NIW2-305: publish the tarball produced by `bun pm pack`.                                                     |
| A `BREAKING CHANGE` footer would publish 1.0.0 from 0.0.0                                                                          | NIW2-303 and NIW2-308 are breaking.                                                                                                                                                            | Set `bump-minor-pre-major` in release-please, or ship as `feat:` with migration notes (NIW2-303 Q3).         |
| Nobody has looked at the redesigned panel or the example in a browser                                                              | Layout, spacing, dark mode and phone width are unverified.                                                                                                                                     | Manual pass at http://localhost:3000/admin (playground) and http://localhost:3100/admin (example).           |

## Open questions for the owner

Every question carries the spec's recommended answer. None is decided.

### NIW2-308 data model (the important ones)

1. Better Auth only, or does the kit own migrations for raw Drizzle/Prisma hosts? Recommended: Better Auth only in 0.x.
2. Must one add-on target several subject types at once (users and organizations)? Recommended: no, one subject per instance; an `instanceId` option later.
3. Rename the stored `userId` to `subjectId` now? Recommended: yes, in one breaking release, with `userId` as a read alias for one minor.
4. Retention for decided entries and audit rows? Recommended: none in the kit; a `prune` CLI command later.
5. Action parameter forms in the panel in 0.x? Recommended: yes, flat primitives only, in the host-methods phase.
6. Can hooks veto a transition? Recommended: yes, `before*` hooks only.

Where the spec argues with the original framing: "any table" needs a mandatory `subject.authorize` for any model other than `user`; a table prefix gives legibility and collision safety, not isolation; "just pass a method" is two contracts (observe with `on*`, decide with `before*`); an audit log is the cost of host methods that can veto or fail.

### NIW2-303 security

1. Keep the rate-limiting decision as its own ADR (0003)? Recommended: yes.
2. A "resend my status link" endpoint? Recommended: no in 0.x.
3. How to land a breaking change before 1.0 (see blockers)?
4. Early-access limits of 10 requests and 60 status reads per minute per IP: acceptable?
5. Derive `position` on read now, or wait for NIW2-308 to remove the column?
6. Startup warning, not hard error, when email verification is not configured? Recommended: warning.
7. Bulk cap 100 ids with panel chunking, or keep 500 and batch reads? Recommended: 100.

### NIW2-304 data integrity

1. Index every extra reference field by default? Recommended: yes.
2. Make the one-FK-per-host-model rule adapter-aware? Recommended: no in 0.x.
3. Structural Prisma lint enough, or run `prisma validate`? Recommended: the lint.
4. Rename the example's tables here or in NIW2-307? Recommended: NIW2-307.
5. Release as `fix:` or `feat:`? Proposed: `fix:`.

### NIW2-305 release hardening

1. Move to GitHub Team (about $8 a month for two seats, from memory) for tag rulesets and required checks?
2. GitHub App or PAT for release-please? Recommended: GitHub App.
3. Enable immutable releases if the toggle exists on this plan.
4. Provenance stays off while the repository is private.
5. Turn on the org two-factor requirement (currently off).

### NIW2-307 CLI

1. Add `--features a,b` to `add early-access`? Recommended: yes.
2. Type-check the schema in `doctor`? Recommended: no in 0.x.
3. Run the CI replay against the committed example only? Recommended: yes.
4. Windows support for spawned commands: out of scope for v0.1?
5. Cross-file plugin resolution in `doctor`? Recommended: no; name the limit in the output.

### NIW2-300, NIW2-301, NIW2-306 (retroactive)

1. Who does the browser pass, and when?
2. Server-side search and pagination for early access before v0.1, or is the 5,000-row ceiling acceptable?
3. Regenerate the docs screenshots (they show the old panel) in which PR?
4. Should the CLI replace the hand-wired example, or keep both as "expected" and "actual"?
5. Generate the example's schema with `npx auth generate --output`?
6. Browser checks (Playwright) for the example in CI, or is the HTTP smoke test the ceiling?
7. Turn production-checklist items into `doctor` checks?
8. Route every future URL prop through the URL guard by rule?
9. Who rewrites the getting-started line "The CLI is still being built"?

## GitHub settings checklist

Works on the Free plan today:

1. Actions spending limit and alerts (org billing).
2. Default `GITHUB_TOKEN` permissions → read (currently write).
3. Allowed actions: GitHub-owned plus `oven-sh/setup-bun`, `googleapis/release-please-action`, `actions/create-github-app-token`; require full-SHA pinning (currently off).
4. Dependency graph, Dependabot alerts and security updates on (currently off).
5. Release identity: a GitHub App installed on this repository only (`RELEASE_APP_CLIENT_ID` variable, `RELEASE_APP_PRIVATE_KEY` secret, `RELEASE_ACTOR` variable), or a fine-grained PAT as fallback.
6. Immutable releases, if the toggle is offered.
7. Delete the stale `production` environment once nothing references it.
8. Org two-factor requirement on.

Needs GitHub Team: a `v*` tag ruleset, a `main` ruleset requiring `Validate ✅` only, deployment tag patterns on the `release` environment. Needs Enterprise: required reviewers on the environment, artifact attestations.

Never make `Example 🧪` or `Lowest peers 🔻` required: both are path-filtered and would block merges forever.

## Learned along the way

Better Auth 1.7.7 (read from its source unless marked):

- Composite unique indexes exist: `DBTableIndex` accepts `unique: true` over several fields (used by the `device-authorization` plugin). The old repo claim that Better Auth has no composite unique is wrong.
- Field options `index` and table-level `indexes` reach the Drizzle and Prisma generators and `auth migrate`.
- `references.onDelete` defaults to `cascade`.
- `database.schemaName` is Postgres-only and moves every auth table, so a kit-only Postgres schema is not reachable through its generators.
- Adapter transactions are opt-in per host (the Drizzle adapter uses `config.transaction ?? false`).
- `auth migrate` works only with Kysely, adds tables, columns and indexes, and never drops.
- Client IP: a single-value `X-Forwarded-For` is trusted as is; a multi-hop chain without `advanced.ipAddress.trustedProxies` resolves to no IP, and the rate limiter puts every visitor in one shared bucket.
- The Better Auth CLI loads the host config with `.env` files and accepts only `auth`, `default.auth` or `default` exports, so a factory-built `betterAuth()` cannot be loaded by it.
- The Prisma generator names a relation after the target model and writes no relation name, so two references to `user` on one model produce an invalid schema.

Packaging and tooling:

- `bun pm pack` resolves `catalog:` ranges in the packed `package.json`; `npm pack` does not.
- Bun 1.3.14 reads a lockfile written by Bun 1.4.2 unchanged under `--frozen-lockfile`.
- The declaration build was killed on CI because the `include` brace globs matched nothing, so the bundler opened 16 TypeScript programs (8 GB). One glob per package gives one program and a build under 1 GB; no heap flag is needed (fixed in #23).
- TanStack Start builds a fetch handler, not a server; the example's `start` wraps it in `Bun.serve`.
- Oxfmt reads only the root `.gitignore`; lefthook passes staged spec files to oxfmt explicitly, so files under `docs/specs/` get formatted on commit despite `.prettierignore`.

Process:

- Agent working files under the session scratchpad (`/private/tmp/...`) vanish when the session restarts; the original audit reports were lost that way and rebuilt into the findings file next to this one. Keep durable notes in the repository or outside `/tmp`.
- A worktree per ticket let five agents work in parallel without file collisions; give each parallel branch its own ADR number range.
- The Linear label `hermes` appears to trigger an automated agent, so the new tickets were created without it.

## Environment notes

- Playground: `bun run dev` at the repo root, http://localhost:3000; demo data with `cd apps/playground && bun run seed`; local admin `admin@example.com` / `admin12345` (dev database only).
- Consumer example: `bun run example:install`, then `cd examples/tanstack-start && bun run dev`, http://localhost:3100; `bun run seed`, `bun run make-admin <email>`, `bun run smoke`.
- Design source: Claude Design project "Admin Panel" (`Admin Panel.dc.html`, Niway design system), project id `e99e581d-56ca-4ef7-af2a-7d5fcb78f5f2`.
- Both dev servers were stopped on 2026-10-12.
