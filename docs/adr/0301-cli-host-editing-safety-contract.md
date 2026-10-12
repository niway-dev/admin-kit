# ADR 0301: Safety contract for a CLI that edits the host's files

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** partial. Confinement of writes, per-file diff and consent, no overwrite,
  own-key lookups and the no-TTY refusal are on branch
  `feature/niw2-307-ak-13-wire-the-consumer-example-with-the-real-cli-cli`
  (`packages/cli/src/paths.ts`, `changes.ts`, `config.ts`, `add.ts`). Confinement of reads,
  the allowlist, `--dry-run`, the `--yes`-never-unpinned rule and two-phase validation are
  pending (spec `docs/specs/NIW2-307-ak-13-cli-wiring-and-security.md`, section 3).
- **Numbering:** starts at 0301 because sibling tickets create ADRs in parallel; `docs/adr/`
  did not exist before this ADR.

## Context

`admin-kit init|add|doctor` runs inside a developer's checkout and edits that project's
source: the Better Auth server and client files, a schema file, a route, and its own
`admin-kit.json`. Its inputs are files anyone with write access to the repository controls:
`admin-kit.json` (committed, edited by teammates, templates and pull requests),
`drizzle.config.ts`, symlinks in the tree, and the source files themselves. The developer
running the CLI has their shell environment and secrets.

The consumer-example audit (NIW2-301, finding I6) could not review the CLI because the stack
only had a `--help` stub; once the real CLI arrived, the first run on the example found paths
from `admin-kit.json` used unvalidated, add-on ids resolved through the prototype chain, and
an external package downloaded and executed with `--yes` and no version pin. NIW2-250 required
"every write shows a diff and asks to confirm; `--yes` skips the prompt" but did not say what
`--yes` covers, where the CLI may read, or what happens to a file that already exists.

## Decision

The CLI follows these rules; every command and every future check is measured against them.

1. **Confinement.** Every path the CLI reads or writes resolves inside the real project root
   (`realpath` of `--cwd` or the current directory). A path is a plain relative path: no `..`,
   not absolute, no drive letter, no leading `-`. The nearest existing ancestor's real location
   decides; a dangling symlink is refused. Directory walks do not descend into symbolic links.
   The one sanctioned read above the root is `node_modules/<package>/package.json`, walked
   upward, JSON-parsed, with the `version` field validated against `^\d+\.\d+\.\d+$`.
2. **Allowlist for generated code.** A value that reaches generated TypeScript or a printed
   command matches `^[A-Za-z0-9_./$()\[\]@-]+$` (paths) or `^\w+$` (identifiers, table
   names). Anything else is refused with the config key named, before any write.
3. **One write path.** Files are written only by `review()`, which prints a unified diff and
   asks per file. `before === after` writes nothing. A temporary directory from
   `mkdtempSync` is the only other write location and is removed in `finally`.
4. **No overwrite.** A file the CLI did not generate in this run is never replaced: a
   scaffold that exists and differs is reported ("left alone"); a file the CLI edits is
   changed by an AST-positioned splice shown in the diff. There is no `--overwrite`.
5. **Consent and `--yes`.** `--yes` approves exactly two kinds of action: the writes shown as
   diffs, and the one process the CLI may spawn (ADR-0302), only when that process is pinned
   to an exact version; an unpinned package is never run under `--yes`. Diffs print with
   `--yes` too. Without a terminal and without `--yes` the answer is no, nothing is written,
   and the exit code is 1.
6. **`--dry-run`.** Prints every diff and every command, writes nothing, runs nothing, exits
   0, and ends with a count of files that would change and commands that would run.
7. **Two-phase.** All planned targets are validated before the first write, so a late
   refusal leaves nothing half-written.
8. **No ambient reads.** The CLI reads no `.env` and no environment variable beyond `cwd`
   and `stdin`; detection reads code files only and prints no file content except the diffs
   of files it changes and the schema it generated.
9. **Own keys only.** Lookups keyed by user input use `Object.hasOwn`.

## Alternatives rejected

- **Blacklist of dangerous characters** (the branch's current `isSafeRelativePath`): gives up
  nothing today, but every new sink (a printed command, a YAML snippet) needs a new entry.
- **Trust `admin-kit.json`** because the user wrote it: gives up safety against the file's
  other authors (teammates, templates, pull requests).
- **`--overwrite` flag** as shadcn has: gives up the invariant that a scaffold is the host's
  once written; the example's admin route shows why the divergence is wanted.
- **Separate flags per consequential action** (`--yes` for writes, `--run-generator` for the
  spawn, create-t3's `--CI` style): gives up the single flag CI and agents already pass, for
  one second action that is pinned and printed. Reopened if a second spawn appears.
- **Git-clean gate** (codemod style): gives up running in non-git directories and adds a
  check the per-file diff already provides.
- **Running the host's formatter** after a splice: gives up the "one spawn" rule for cosmetic
  output.

## Consequences

- Monorepo hosts whose `drizzle.config.ts` points outside the app root get a `warn` from
  `doctor` and a manual step from `add` instead of a silent read.
- Paths with spaces or non-ASCII letters are refused with the key named; the user gets a
  manual step.
- `--yes` in CI on a project without `better-auth` installed prints the generator command
  instead of running `auth@latest`.
- Every new command or check inherits a test obligation: it must have a failure in the spec's
  testing table (F1-F22) that proves it keeps rules 1-9.
- The no-TTY exit 1 stays: a script that forgot `--yes` fails loudly, which is the point.

## Non-goals

- Protecting against a malicious `@niway/admin-kit` package itself (supply chain of the kit is
  NIW2-305).
- Sandboxing the process the CLI spawns (ADR-0302 decides whether and how to spawn; what it
  does once running is the Better Auth CLI's contract).
- Windows path and shim semantics.
- Cross-file resolution of plugin bindings.

## Reopen when

- A second process spawn is added to any command (then split `--yes`).
- A host needs a path the allowlist refuses and a manual step is not an acceptable answer
  (then widen the allowlist with that case's test, never remove it).
- `doctor` is asked to fix anything (then this ADR and the tool-doctor pattern are both in
  question; `add` is the fixer).
- A write is needed outside `review()` for a legitimate reason (then extend `review()`, do not
  bypass it).
