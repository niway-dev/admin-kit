# ADR 0202: release-please acts as a GitHub App, not as a person

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** using the documented PAT fallback: `.github/workflows/release-please.yml` authenticates with `secrets.RELEASE_PLEASE_TOKEN` (from the `production` environment) and `RELEASE_ACTOR` is set to `csdev19`. The GitHub App path remains documented here if we adopt a bot identity later.

## Context

release-please needs a token to open the release PR and, on merge, to create the tag and the GitHub Release. The default `GITHUB_TOKEN` cannot be used: GitHub suppresses workflow runs for events created with it, so the tag would appear and `release.yml` would never fire (release-please README, quoting GitHub). The hub's playbook therefore stores a fine-grained PAT in the `production` environment.

On this repository that design never ran: every push to `main` has failed with `Input required and not supplied: token`, because the PAT was never created, and the organization's Free plan does not provide environment secrets for private repositories. The repository has one collaborator (the owner), so a PAT would also make the release identity and the owner's laptop identity the same account, which defeats the tag-origin gate of ADR 0201.

## Decision

- Create a GitHub App owned by the `niway-dev` organization (suggested slug `niway-release`), permissions Contents read/write, Pull requests read/write, Issues read/write (labels), installed on `admin-kit` only.
- Store the App's client id as repository variable `RELEASE_APP_CLIENT_ID` and its private key as repository secret `RELEASE_APP_PRIVATE_KEY`. Repository-level, not environment-level.
- `release-please.yml` mints an installation token per run with `actions/create-github-app-token` (SHA-pinned), scoped with `permission-contents: write`, `permission-pull-requests: write`, `permission-issues: write`, and passes it as `token:` to `googleapis/release-please-action`. `permissions: {}` stays at workflow and job level; the job declares no environment.
- Repository variable `RELEASE_ACTOR` holds `<app-slug>[bot]`; ADR 0201's `verify` job compares `github.actor` against it.

Fallback, if the owner declines the App: a fine-grained PAT limited to this repository (Contents RW, Pull requests RW, Issues RW, expiry at most one year) stored as repository secret `RELEASE_PLEASE_TOKEN`, and `RELEASE_ACTOR` set to the owner's login. The workflow supports either through the `token:` expression; the header documents which is in use.

## Alternatives rejected

- **Fine-grained PAT in an environment** (hub playbook): environment secrets are unavailable here; and the identity is a person's.
- **Fine-grained PAT as a repository secret**: works in two minutes; kept as the fallback. Gives up: expiry handling (one-year cap), and the release identity being distinguishable from the owner's laptop.
- **Classic PAT with `repo`**: broader than needed, no per-repository scoping.
- **Default `GITHUB_TOKEN` plus a `workflow_dispatch` publish**: the dispatch checks out whatever ref is passed and can ship an unreleased commit; replaces an automatic chain with a manual one.
- **`GITHUB_TOKEN` plus `workflow_run` or `repository_dispatch` chaining**: still requires a token that can trigger events; same problem moved.

## Consequences

- Tokens live one hour and are revoked in the action's `post` step; nothing long-lived sits in the repository settings except the App's private key, which cannot act without minting.
- The tag and the release PR are authored by `<app-slug>[bot]`, so ADR 0201 can refuse tags from anyone else, including the owner's own account.
- One more SHA-pinned third-party action in the trust set (`actions/create-github-app-token` is GitHub-owned).
- Setup is manual and longer than a PAT: create the App, generate a key, install it, store two values (spec checklist #5).
- `github.actor` being `<app-slug>[bot]` for App-pushed tags is stated from memory; the first real release prints it and the gate is adjusted if needed (ADR 0201 reopen condition).

## Non-goals

- Using the App for anything but release-please (no deploys, no comments, no other repositories).
- Replacing the owner's own `gh` authentication or the SSH deploy path.

## Reopen when

- GitHub allows `GITHUB_TOKEN`-created tags to trigger workflows (would remove the need for any extra identity).
- The organization gains a second maintainer who should be able to cut releases without the App (the App still works; the question becomes who may install or rotate it).
- The App's key must be rotated: that is routine, not a reopen; but a leak of the key is, because it also invalidates ADR 0201's actor gate until rotated.
