---
title: Admin panel
description: The black glass admin panel, the sections a host adds to it, and the experimental controls it exports to build them.
lastVerified: 2027-01-01
paths:
  - packages/admin/src/panel.tsx
  - packages/admin/src/use-addons.ts
  - packages/ui/src/public.ts
  - packages/ui/src/primitives/data-table.tsx
  - packages/ui/src/primitives/entity-list.tsx
  - packages/ui/src/primitives/action-menu.tsx
  - packages/admin-kit/src/admin.ts
  - packages/admin-kit/src/ui.ts
  - packages/admin-kit/src/ui.test.tsx
  - apps/playground/src/routes/admin.tsx
---

## What it does

An operator opens one full-screen panel with a section per add-on the backend has installed
(waitlist, early access, features), followed by the host's own sections. The built-in sections
render what the backend declares in the black glass design (translucent surfaces over one drawn
backdrop, Newsreader titles, Commissioner text, Geist Mono data, a monochrome accent). Hosts write
their sections with the table, form controls, dialogs and layout from `niway-admin-kit/ui`.

## How it works

1. `AdminPanel` asks each add-on the client knows about whether it is installed (`use-addons.ts`).
2. A 401 or 403 from that probe blocks the whole panel.
3. The sidebar lists the installed add-ons, then `sections`; the active one is `section` when the
   host controls it, else the person's pick, else the first.
4. A host section's `render` runs as a component keyed by its id, inside the panel's theme,
   toasts and locale.
5. `niway-admin-kit/ui` re-exports a named list from `packages/ui/src/public.ts`; `admin.css`
   holds the classes of both entry points.
6. For KPIs and people or account lists the list has `StatTile`, `TileRow`, `Avatar`, `Meter`,
   `ActionMenu`, `CopyField`, `ActionBanner`, `EntityList` and `EntityRow`.

## Contracts

- **A host section is not an authorization boundary.** Every endpoint it calls checks for itself
  that the caller is an admin.
- The public names are pinned by `ui.test.tsx`, so adding or removing one is a deliberate change.
- The published declarations import only packages the consumer gets (`exports.test.ts`).

## Decisions

- **The default accent is monochrome:** near-black in light, near-white in dark. `branding.accent`
  keeps overriding it exactly as before.
  _Rejected:_ keeping the old purple default.
  _Reopen when:_ the owner picks another default accent or host feedback asks for a colour.
- **Glass belongs to `AdminPanel` only.** `WaitlistForm` and `EarlyAccessButton` share the tokens,
  fonts and pill buttons but sit on a host's page, so their surfaces stay opaque and they get no
  backdrop; `surface` resolves to opaque outside the panel's glass theme.
  _Rejected:_ glass on the public components, or the backdrop in `ThemeRoot`.
  _Reopen when:_ a host asks for glass on its own page or the public components need the backdrop.
- **The dark backdrop is dimmer than drawn.** Bare text on the dark drawing measured 1.5:1
  (secondary) and 2.5:1 (title) at 1024 px, below the kit's WCAG AA 4.5:1, so dark stops cap at
  `#4d4d4d` (`#a6a6a6` and `#5c5c5c` change) and the light `#c9c9c7` becomes `#cccccc` (4.43:1 to
  4.57:1); shapes stay as drawn.
  _Rejected:_ matching the drawing exactly and failing AA on bare text over the backdrop.
  _Reopen when:_ the drawing changes, text leaves the backdrop or the contrast target changes.
- **Fonts ship inside the package under the kit's own family names, and icons are bundled.** The
  panel uses Newsreader for titles, Commissioner for text and Geist Mono for data. `admin.css`
  carries self-hosted Latin and Latin Extended faces as `AdminKit Newsreader`,
  `AdminKit Commissioner` and `AdminKit Geist Mono` with relative `url(./fonts/...)` references
  and licence files; `lucide-react` is a dev dependency bundled and tree-shaken, never a peer or a
  remote request.
  _Rejected:_ a Google Fonts link, `lucide-react` as a peer dependency, a system font stack with no
  icon set, hand-copied icons, or bare family names a host's own font could replace.
  _Reopen when:_ a host reports a measurable bundle or install problem, needs a script beyond
  Latin/Latin Extended, the `@fontsource-variable` packages change layout or licence, or
  `lucide-react` stops shipping an ES build `noExternal` can shake.
- **Tests guard the font and icon decisions.** `exports.test.ts` fails on a remote or missing
  `url()` in `admin.css`, a bare `Geist`, `Newsreader` or `Commissioner` family, or any built JS
  import of `lucide-react`.
  _Rejected:_ relying on review to catch a CDN font or a runtime icon import.
  _Reopen when:_ the CSS or font/icon pipeline changes.
- **Built-in sections stay static; hosts may add sections after them.** Hosts need pages of their
  own and a sign-out, and without them had to override the panel's layout with CSS.
  _Rejected:_ eject or copy-in of the panel, which forks it.
  _Reopen when:_ hosts ask to replace or reorder built-in sections.
- **`niway-admin-kit/ui` is a named, `@experimental` list, supported only inside `AdminPanel`.**
  Theme, portals, toasts and locale come from the panel, and a short list keeps breaking changes
  rare.
  _Rejected:_ `export * ` of the whole UI package.
  _Reopen when:_ a consumer needs the controls outside the panel.
- **`DataTable` is controlled and server-driven, without TanStack Table.** The backend sorts and
  pages.
  _Rejected:_ TanStack Table, which adds logic nobody uses yet.
  _Reopen when:_ someone needs column resize, hide or reorder.
- **Waitlist and Early access use `DataTable` too,** so the public table is the one we run.
  _Rejected:_ keeping their own table code beside the public one.
  _Reopen when:_ the built-in tables need something hosts should not have.
- **A host section is not an authorization boundary.** With no add-on installed, nothing has
  verified the caller.
  _Rejected:_ treating the add-on probe as the panel's login check.
  _Reopen when:_ the kit gains a session probe independent of add-ons.
- **Everything public is composable:** small parts, slots that take `ReactNode`, and `DataTable`
  built only from exported parts. A host that outgrows `DataTable` recomposes them.
  _Rejected:_ growing `DataTable` props until they cover every case, which ends in forks.
  _Reopen when:_ the parts cannot express a real host table.
- **Generics infer from the least the host must pass.** A wrong column id or section id and a
  half-wired pair of props fail at compile time.
  _Rejected:_ type arguments the host writes by hand, or ids typed as `string`.
  _Reopen when:_ inference breaks for a real host type.
- **With host sections present, a failed add-on (not 401/403) shows its error in its own
  section.** A waitlist outage must not lock operators out of a host section.
  _Rejected:_ the full-screen error, which stays when there are no host sections.
  _Reopen when:_ a failed add-on leaves a host section unusable in practice.
- **`client` stays required,** even for a host that only wants its own sections.
  _Rejected:_ an optional client.
  _Reopen when:_ a host runs the panel with no kit backend at all.

## Gotchas

- React bubbles events out of portals. `ActionMenu` stops its own clicks, and `DataTable` and
  `EntityRow` ignore clicks from outside their DOM (`row-click.ts`).
- `EntityRow` with `onClick` makes the title and subtitle a button, so neither may hold a control.
- A wrapper around `DataTable` is generic over `Row` and `Columns` and takes
  `DataTableProps<Row, Columns>` whole. Without `Columns`, `sort.by` widens to `string`; `Omit`
  collapses the paired props (`page` with `onPageChange`) and the wrapper stops type-checking.
- `sort.by` is typed as any column id, not only the sortable ones, so a narrower `useState` type
  for the sort does not compile.
- Better Auth's `signOut()` resolves with `{ error }`; an `onSignOut` that does not throw it
  reports success.
- The panel does not probe again after sign-out. The host navigates away.
