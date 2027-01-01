# NIW2-300: AK-07 Niway admin panel redesign + early-access admin screen

> **Retroactive spec.** It documents work that was already built and is under review in PR
> niway-dev/admin-kit#9 (draft, head `02119b1`). It was written after the code, from the code,
> the commit history and the PR description, so it is a record of what was decided and shipped,
> not an approval that preceded implementation. Where the build did not meet an acceptance
> criterion, the criterion is left unchecked below.
> Path: `docs/specs/NIW2-300-ak-07-niway-admin-panel.md` · Linear:
> https://linear.app/niway/issue/NIW2-300 · Written: 2026-10-12 · Epic: NIW2-245 (Admin Kit v0.1) ·
> Stacked on NIW2-248 (branch
> `feature/niw2-248-ak-03-early-access-add-on-featurealpha-lists-approve-typed`).

## One-minute block

### Summary

The admin panel moved from the AK-04 placeholder styling to the Niway visual direction (the
Claude Design project "Admin Panel", Niway design system) and gained the early-access admin
section it lacked. The change is **UI only**: `packages/ui` (design system) and `packages/admin`
(the panel) changed, plus the playground and the package build; `core`, `waitlist` and
`early-access` did not. The panel now ships Geist as self-hosted fonts and Lucide icons bundled
into the package, so a host installs nothing and the panel makes no request to a CDN. It is
reported working by its unit tests and an HTTP smoke test; **it has not been looked at in a
browser.**

### Decisions

| Decision                                                                                                       | Why                                                                                                                                                                                     | ADR                                                                      |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| UI-only scope: no change to `core`, `waitlist`, `early-access`                                                 | Keeps the review to one layer and lets the backend tickets (AK-09, AK-10) move independently; the panel renders what the backend already exposes                                        | none                                                                     |
| Self-host Geist and Geist Mono under the kit's own family names; bundle `lucide-react` into the package        | An embeddable panel must not make third-party requests from the host's page, and must not ask the host to install UI dependencies; own family names prevent collisions with a host font | [admin panel feature doc](../features/admin-panel.md#decisions) (migrated) |
| WCAG AA (4.5:1) wins over exact Niway token values                                                             | Status text on tints and the solid danger button were below 4.5:1 with the design's values; `tokens.test.ts` enforces the ratio in both schemes                                         | none                                                                     |
| One TypeScript program for the whole workspace in `packages/admin-kit/tsconfig.json`                           | The old `include` used brace globs, which TypeScript does not expand, so the declaration bundler opened a program per module (16 programs, 8 GB); one program builds in under 1 GB      | none (build detail, reversible)                                          |
| Early access lists client-side, up to 5,000 rows (25 pages of 200)                                             | The early-access `list` endpoint has no search; a UI-only change cannot add it. Loading everything keeps search, filters and sort consistent in the browser                             | none (follow-up noted)                                                   |
| Source and Language filter options come from the newest 200 waitlist entries                                   | There is no distinct-values endpoint; one page of recent entries approximates the options without a second table scan                                                                   | none (follow-up noted)                                                   |
| Custom-action icons are inferred from the action id (`send`, `mail`, `note`, `export`, `copy`, fallback `zap`) | Backend actions carry only `id` and `label`; adding an `icon` field is a backend change, out of scope here                                                                              | none                                                                     |
| `theme` prop (`system` default, `light`, `dark`) scoped to the panel root                                      | The panel must follow the visitor's scheme by default and still let a host force one without touching the host page                                                                     | none                                                                     |
| New panel props `backHref`, `signInHref`, `user`                                                               | A full-screen panel needs a way back and a sign-in target on the 401 screen; the sidebar shows who is signed in                                                                         | none                                                                     |

### Open questions

1. Who does the manual browser pass (layout, spacing, dark mode, phone width) and on which
   checkpoint? Nothing in this PR was seen rendered.
2. Should early access get server-side search and pagination (a backend change) before the first
   host with more than a few thousand requests, or is the 5,000-row ceiling acceptable for v0.1?
3. Should the docs screenshots be regenerated from the redesign in this PR, or in the docs PR
   that follows? They still show the AK-04 panel.

### Out of scope

- Any backend change: new endpoints, server-side search for early access, a distinct-values
  endpoint for filters, an `icon` field on actions, an auto-approve switch or a "granted directly"
  field (the backend does not expose them).
- Eject, copy-in blocks or per-app UI customization beyond branding, theme and locale. This was out
  of scope at approval; see the [admin panel feature doc](../features/admin-panel.md#decisions) for what hosts may add today.
- User management (Better Auth's own dashboard covers it).
- Visual regression testing or browser automation.
- URL safety of `logoUrl`, `backHref` and `signInHref` (done in NIW2-306, AK-12).

## Relationship to the AK-04 spec

[`NIW2-249-ak-04-design-system-admin-panel.md`](./NIW2-249-ak-04-design-system-admin-panel.md)
remains the contract for what the panel is (opinionated, one section per add-on, precompiled
CSS, backend-declared fields and actions). What a host may change in the UI is recorded in the
[admin panel feature doc](../features/admin-panel.md#decisions). This spec supersedes it in these parts:

- **UI settings.** AK-04 allowed only app name, logo, accent and locale. The panel now also takes
  `theme`, `backHref`, `signInHref` and `user`. None of them customizes the look beyond the color
  scheme.
- **Fonts and icons.** AK-04 said nothing about them. The panel now self-hosts its fonts and
  bundles its icons (now in the [admin panel feature doc](../features/admin-panel.md#decisions)).
- **Sections.** AK-04 listed the waitlist. The panel now has a waitlist and an early-access
  section, with a sidebar instead of a single page.
- **Design source.** AK-04 referenced `shadcn-cssinjs` and `blenx-ui` as styling references. The
  visual source is now the Claude Design project "Admin Panel" on the Niway design system; the
  StyleX + Base UI stack is unchanged.

## What was built

Commits on the branch, oldest first (all 2026-10-11, merged with the base on 2026-10-12):

| Commit    | Change                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `d965b80` | `build(admin-kit)`: self-host Geist fonts and bundle `lucide-react` into the package                                                       |
| `c601ade` | `feat(ui)`: Niway tokens, dark scheme and a `theme` option on `ThemeRoot`                                                                  |
| `75c1a62` | `feat(ui)`: restyle primitives to Niway; add `Icon`, `IconButton`, `Tooltip`, `Switch`, `SidebarNav`/`SidebarItem`, `Toolbar`              |
| `31f7d92` | `feat(ui)`: restyle `WaitlistForm` and `EarlyAccessButton`; tests for the fonts and icon bundling                                          |
| `b7c50af` | `build(admin-kit)`: type the whole workspace in one program so the declaration build fits in memory                                        |
| `93662fa` | `feat(ui)`: panel shell layout, table footer, and the `en`/`es` copy of the waitlist and early-access sections                             |
| `814cf30` | `feat(admin)`: sidebar panel with the redesigned waitlist and a new early-access section                                                   |
| `135d187` | `feat(playground)`: `ai-assist` feature, a `send-invite` action that fails for non-approved entries, a seed script, a full-screen `/admin` |

51 files changed, about 6,500 lines added and 1,000 removed.

### Design system (`packages/ui`)

- `tokens.stylex.ts`: Niway palettes for light and dark (surfaces, text, borders, accent,
  positive/warning/danger/neutral with quiet tints and text variants, focus ring, shadows), type
  scale, spacing, radius. Dark follows `@media (prefers-color-scheme: dark)`; `ThemeRoot` can force
  either scheme for the panel only. StyleX hashes every variable, so none can clash with the
  host's `--background` or `--primary`.
- Accent derivation: from one `accent` the root derives hover, quiet tint, text accent, focus ring
  and a readable text color, with `color-mix` against the root's own `mixTarget`, `quietPercent`
  and `surfaceCard`, so the derived values follow the scheme in force.
- Primitives restyled: button, input, select, table, badge, dialog, tabs, toast, checkbox, display
  pieces, layout pieces. New: `Icon` (bundled Lucide set), `IconButton` with tooltip, `Tooltip`,
  `Switch`, `SidebarNav`, `SidebarItem`, `Toolbar`, and the shell (`PanelLayout`, `PanelSidebar`,
  `PanelMain`, `SidebarUser`, `Brand`, `MessageScreen`, `PanelSkeleton`).
- Fonts: Geist and Geist Mono (SIL OFL 1.1) from `@fontsource-variable/*`, Latin and Latin
  Extended subsets, emitted to `dist/fonts/` next to `admin.css` and registered as
  `AdminKit Geist` / `AdminKit Geist Mono` (`packages/admin-kit/build/fonts.ts`). The licence
  files ship alongside.
- `i18n.ts`: every new string exists in `en` and `es`.

### Panel (`packages/admin`)

- Props: `client`, `branding { appName, logoUrl, accent }`, `locale`, **`theme`**, **`backHref`**,
  **`signInHref`**, **`user { name?, email }`**.
- A sticky sidebar with one entry per installed add-on and its pending count (from `stats`), the
  signed-in admin, and "Back to app". Below 900px the sidebar becomes a top bar.
- Full-panel states from `useAddons`: loading skeleton, unauthorized (401, with a sign-in link),
  forbidden (403), error with retry, and "no add-ons installed" with the install snippet. A 404
  from an add-on's `config` hides that section; any other failure is shown, never swallowed into
  an empty panel.
- **Waitlist section**: stat tiles that filter by status; search; Source and Language filters;
  sortable columns including the backend's `additionalFields`; icon row actions; a floating bulk
  toolbar; a detail drawer; confirm dialogs; toasts that report partial results; client-side CSV
  export (pages through `list` at 200 per page, at most 50 pages, and quotes a leading `=`, `+`,
  `-`, `@`, tab or CR so a cell cannot run as a spreadsheet formula); "Copy embed code"; empty and
  no-match states.
- **Early-access section (new)**: feature cards (all features plus one per configured feature),
  status tabs with counts, search, a table, single and bulk approve, reject and revoke, a detail
  drawer, and a "Grant access" dialog by email or user id.

### Package build (`packages/admin-kit`)

- `tsdown.config.ts`: `noExternal` adds `lucide-react` (tree-shaken to the icons used);
  `inputOptions.resolve.mainFields` tells the neutral-platform build where Lucide's ES build is;
  the StyleX plugin receives the font assets and prepends the `@font-face` rules to `admin.css`.
- `tsconfig.json` includes `../{core,waitlist,early-access,ui,admin,cli}/src/**/*` and excludes
  tests, so the declaration build types the workspace once. The PR measured about 35 s instead of
  about 57 s for the build, with the same output.
- `exports.test.ts`: every `url()` in `admin.css` is a relative file that exists in `dist` and
  none is remote; the stylesheet uses `AdminKit Geist` and never a bare `Geist`; no built JS
  imports `"lucide-react"`; every CSS rule carries the kit's class prefix or is the tokens `:root`.

### Playground and docs

- `apps/playground`: `/admin` is a full-screen route (the app shell hides its header), passes
  `backHref`, `signInHref` and the session user; `earlyAccess` has three features
  (`cloud-beta`, `alpha`, `ai-assist`); a `send-invite` bulk action throws for non-approved entries
  to exercise partial failures; `bun run seed` adds about 80 waitlist entries, 24 people and about
  30 early-access requests, deterministically and rerunnably.
- `apps/documentation/.../admin-panel.md`: the four new props and the demo-data section. The
  prose still said the panel shows only the waitlist; NIW2-306 fixed that.

## Decisions taken during the build, and why

1. **UI-only scope.** The early-access screen needed the add-on from NIW2-248, so the branch is
   stacked on it, but no backend file changed. Every limitation below follows from this choice,
   and each is a backend follow-up rather than a UI bug.
2. **Self-hosted fonts, bundled icons** (now in the [admin panel feature doc](../features/admin-panel.md#decisions)). A panel that lives inside a customer's app
   must not phone Google Fonts or a CDN from that page (privacy, CSP, offline builds), and must
   not make the host install `lucide-react`. The fonts are registered under the kit's own family
   names so a host that loads its own Geist cannot replace the panel's and vice versa.
3. **WCAG AA over exact Niway values.** `positiveText`, `warningText`, `dangerText` on their quiet
   tints, `textAccent` on the accent tint, and white on `dangerSolid`/`dangerSolidHover` are
   darker than the design's values so they reach 4.5:1 in both schemes. `textTertiary` is below
   4.5:1 on white and is documented as icons and decoration only.
4. **Declaration build memory.** The old `tsconfig.json` built one TypeScript program per
   workspace module because its brace-glob `include` matched nothing. One program covers the six
   private packages and the build needs no heap flag (see AGENTS.md); this was why the `Validate`
   job on #4 was being killed.
5. **Client-side early access.** `list` for early access caps `limit` at 200 and has no search.
   The section loads pages until it reaches `total` or 25 pages (5,000 rows) and then filters,
   sorts and searches in the browser. A slow earlier request cannot overwrite a newer one.
6. **Filter options from 200 recent entries.** Source and Language options come from one
   `list` call sorted by `createdAt desc` with `limit: 200`. A value that appears only in older
   entries is not offered.
7. **Icons inferred from action ids.** `actionIcon()` maps `invite|send`, `mail`,
   `log|contact|note`, `export|download`, `copy` to Lucide names and falls back to `zap`.
8. **Theme scoped to the panel.** `theme` sets `color-scheme` and the token overrides on the
   panel root, never on `html` or `body`, so a host page keeps its own scheme.

## Known gaps and follow-ups

- **Not verified in a browser.** No browser automation was available; layout, spacing, dark mode
  and phone width were not seen rendered. The PR says so; this spec repeats it so the manual pass
  cannot be skipped by accident.
- **Docs screenshots are stale.** `apps/documentation/src/assets/admin-panel/*.png` date from
  PR #3 (the AK-04 panel) and were not regenerated.
- **Server-side search and pagination for early access** (backend). The 5,000-row ceiling is a
  safety stop, not a product limit; a host past it sees a truncated list with no warning.
- **Distinct-values endpoint for filters** (backend). Would replace the 200-entry sample for
  Source and Language.
- **`icon` on backend actions** (backend). Would replace the id heuristic.
- **Auto-approve switch and "granted directly" field** need backend support before the panel can
  show them.
- **Audit findings in the panel code** that other tickets own: `logoUrl`, `backHref`, `signInHref`
  were not scheme-checked here (S11, fixed in NIW2-306); `runAction` surfaces raw host error
  messages (S10, NIW2-303).
- **Bundle size** of the bundled icon set and fonts was not measured against the previous build.
  The audit measured the whole tarball at 33 files and 181 kB after this change.

## Acceptance criteria

State as of 2026-10-12. "Per PR #9" means reported by the PR description; this spec did not re-run
the full gate (only `bun run check:ci` was run while writing it).

- [x] The panel renders the Niway direction: tokens for light and dark, accent derivation, restyled
      primitives, sidebar shell, full-panel states (`packages/ui`, `packages/admin`; unit tests).
- [x] `theme`, `backHref`, `signInHref` and `user` props exist, are documented in `admin-panel.md`,
      and are used by the playground `/admin` route.
- [x] The waitlist section has status tiles, search, Source/Language filters, sortable columns
      including custom fields, row and bulk actions with confirmation and partial-result toasts, a
      drawer, CSV export and embed-code copy (tests in `panel.test.tsx` and the section tests).
- [x] An early-access section exists with feature cards, status tabs, search, approve/reject/revoke
      per row and in bulk, a drawer and a grant dialog (`early-access-section.test.tsx`).
- [x] No request to Google Fonts or any CDN: every `url()` in `admin.css` is a shipped relative
      file (`exports.test.ts`).
- [x] The host installs nothing for icons: no built JS imports `lucide-react` (`exports.test.ts`).
- [x] Text pairs meet WCAG AA 4.5:1 in both schemes (`tokens.test.ts`).
- [x] Every new string exists in `en` and `es` (per PR #9; `i18n.ts`).
- [x] `bun run verify` passes: lint, format, build, types, script types and 239 tests (per PR #9,
      at the PR's head).
- [x] HTTP smoke of the running playground: `/admin` returns 200 and the config, stats and list
      endpoints return the seeded data (per PR #9).
- [ ] Manual browser pass of `/admin`: layout, spacing, dark mode, below-900px top bar, phone
      width. **Not done.**
- [ ] Docs screenshots regenerated from the redesign (plain CSS light and dark, Tailwind, phone).
      **Not done.**
- [ ] The AK-04 criterion "renders correctly inside a Tailwind app and inside a plain-CSS app
      (screenshots in the PR)" re-checked against the redesign. **Not done** (no screenshots in
      PR #9).

## Testing: failures this change must survive

Each item names a failure a test should own. Items marked "owned" have a test on the branch; the
rest are candidates for the manual pass or a later test.

1. A remote `url()` (Google Fonts, a CDN) appears in `admin.css`. Owned: `exports.test.ts`.
2. A font file referenced by `admin.css` is missing from `dist`. Owned: `exports.test.ts`.
3. The stylesheet registers a bare `Geist` family that a host font could override. Owned.
4. Built JS imports `lucide-react` from the host's `node_modules`. Owned.
5. A CSS rule without the kit prefix (a bare `button {}` or `* {}`) restyles the host page. Owned.
6. A text/background pair drops below 4.5:1 in either scheme after a token edit. Owned:
   `tokens.test.ts` (reads the palettes from the source).
7. The light and dark palettes define different token sets. Owned.
8. A 401 or 403 from an add-on's `config` renders an empty panel instead of the blocked screen.
   Owned: `panel.test.tsx`.
9. A 404 from one add-on hides every section instead of that one. Owned.
10. A non-404 failure is swallowed into an empty panel instead of an error with retry. Owned.
11. A bulk action with partial failures reports success. Owned: waitlist and early-access section
    tests.
12. A CSV cell starting with `=`, `+`, `-`, `@`, tab or CR is exported unquoted. Owned:
    `helpers.ts` through the section tests.
13. A slow early-access `list` page arrives after a newer load and overwrites it. Owned by the
    request-id guard; a test for the race is not on the branch.
14. The grant dialog accepts an empty or malformed email. Owned: early-access section tests.
15. A string missing from `es` falls back silently to English. Partially owned (`i18n.test.ts`
    checks fallback behavior, not key parity between `en` and `es`); a parity test is a follow-up.
16. The declaration build opens more than one TypeScript program. Owned by `exports.test.ts`
    (every bundled source is a root of the one program).
17. The sidebar does not collapse below 900px, or the page scrolls sideways at phone width. Not
    owned; manual browser pass.

## Sources and unverified claims

- Design source: Claude Design project "Admin Panel" (Niway design system), as summarised in
  PR #9. The project itself was not re-read while writing this spec.
- The 35 s versus 57 s build time and the 239-test count come from PR #9 and were not re-measured.
- The audit file `admin-kit-wt/_audit/findings.md` (2026-10-12) is the source for S10, S11 and the
  tarball size; it lives outside the repository.
- ADR numbering starts at 0401 for the ADRs created by this stack of retroactive specs because
  other agents are creating ADRs on sibling branches in parallel; `docs/adr/` did not exist in the
  repository before ADR-0401. Earlier specs cite an "ADR-0010" that is not stored in this
  repository.

## Change log

| Date       | Change                                                     | Approved by |
| ---------- | ---------------------------------------------------------- | ----------- |
| 2026-10-12 | Retroactive spec written from PR #9 and the branch history | pending     |
