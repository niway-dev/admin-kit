# ADR 0401: The embeddable panel self-hosts its fonts and bundles its icons

- **Status:** Accepted (recorded retroactively; the decision shipped in PR #9, commit `d965b80`)
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `packages/admin-kit/build/fonts.ts`, `packages/admin-kit/tsdown.config.ts`
  (`noExternal`, `mainFields`), `packages/ui/src/tokens.stylex.ts` (`font`),
  `packages/admin-kit/src/exports.test.ts` (guards)

> Numbering note: ADRs created by the retroactive specs for NIW2-300, NIW2-301 and NIW2-306 start
> at 0401 because other agents are creating ADRs on sibling branches in parallel. This is the
> first ADR stored in this repository; earlier specs cite an ADR-0010 that lives elsewhere.

## Context

`@niway/admin-kit/admin` is a React panel a host app mounts on one of its own routes and styles
with one precompiled stylesheet (`admin.css`). The Niway redesign (NIW2-300) uses Geist and Geist
Mono and about forty Lucide icons. The usual ways to get them are a `<link>` to Google Fonts and a
`lucide-react` dependency the host installs.

Both put something of ours on the host's page that the host did not choose:

- A Google Fonts or CDN request leaks every admin's visit to a third party, needs a `font-src` /
  `style-src` CSP allowance the host may not want, and fails in offline or air-gapped builds.
- A `lucide-react` peer dependency is one more thing to install, one more version range to keep
  compatible, and a surprising requirement for a package whose promise is "one component, one
  stylesheet, no setup".
- A host that already loads its own Geist (another version or subset) under the family name
  `Geist` would silently replace the panel's font, or have its own replaced by ours.

The same stylesheet also serves the public components (`WaitlistForm`, `EarlyAccessButton`),
which land on marketing pages where third-party requests matter even more.

## Decision

1. **Fonts ship inside the package.** The build reads the Latin and Latin Extended variable faces
   of `@fontsource-variable/geist` and `@fontsource-variable/geist-mono` (SIL OFL 1.1), writes the
   `woff2` files to `dist/fonts/` next to `admin.css`, prepends the `@font-face` rules to the
   stylesheet with **relative** `url(./fonts/...)` references, and ships the two licence files
   alongside.
2. **Fonts are registered under the kit's own family names**, `AdminKit Geist` and
   `AdminKit Geist Mono`, kept in sync between `build/fonts.ts` and `tokens.stylex.ts`. The
   stylesheet never declares a bare `Geist`.
3. **Icons are bundled.** `lucide-react` is a `devDependency` of `packages/admin-kit`, listed in
   tsdown's `noExternal`, and tree-shaken to the icons the panel uses. No built JS imports
   `"lucide-react"`.
4. **Tests guard the decision.** `exports.test.ts` fails if any `url()` in `admin.css` is remote or
   points at a file missing from `dist`, if the stylesheet uses a bare `Geist` family, or if any
   built JS imports `lucide-react`.

`react`, `react-dom` and `better-auth` remain peer dependencies (AGENTS.md); this decision does
not change that boundary.

## Alternatives rejected

- **Google Fonts `<link>` or `@import`.** Simplest, but a third-party request from the host's page,
  a CSP allowance, and a broken panel offline.
- **`lucide-react` as a peer dependency.** No bundle growth for hosts that already have it, but a
  mandatory install for everyone else and a version range to maintain across React 19 and Lucide
  majors.
- **System font stack, no icon set.** No assets at all, but the panel stops matching the Niway
  design it was redesigned to match.
- **Inline SVG icons copied into the repository.** Same zero-dependency result, but forty hand-copied
  files to keep in step with upstream fixes instead of a tree-shaken dependency.
- **Registering the fonts as `Geist`.** Matches the design tool's naming, but a host's own Geist
  could replace the panel's (or be replaced) without anyone noticing.

## Consequences

- The tarball carries four `woff2` files and the used icons as JS. The audit of 2026-10-12 measured
  the whole package at 33 files and 181 kB; the size before this change was not measured for
  comparison.
- A host's bundler must resolve relative `url()`s from the stylesheet's own location. Vite,
  webpack and Bun do; a host that copies `admin.css` by hand must copy `dist/fonts/` with it.
- Hosts need no `font-src` allowance beyond `'self'`, and the production checklist can say so.
- Upgrading Geist or Lucide is a `devDependency` bump and a rebuild; nothing changes for hosts.
- Only Latin and Latin Extended subsets ship. A host whose admins write in Cyrillic, Greek or
  Vietnamese falls back to the system font for those glyphs.
- The build depends on the internal layout of the `@fontsource-variable/*` packages (`wght.css`,
  `files/`); a layout change upstream breaks the build loudly (`buildFontAssets` throws when it
  cannot find the expected faces).

## Non-goals

- Letting a host choose a different typeface or icon set. Branding is app name, logo, accent,
  theme and locale.
- Subsetting or self-hosting fonts for the host's own pages. This covers the kit's stylesheet only.
- Reducing the number of icons the panel uses; tree-shaking already keeps only the used ones.

## Reopen when

- A host reports a measurable bundle or install problem from the fonts or icons (for example a
  size budget the panel breaks), with numbers.
- A host needs a script other than Latin for admin UI text, which the shipped subsets do not cover.
- The `@fontsource-variable` packages change layout or licence, or `lucide-react` stops shipping an
  ES build that `noExternal` can tree-shake.
- The kit lets a host choose the typeface or the icons of the panel. Host sections and the
  exported controls (see the [admin panel feature doc](../features/admin-panel.md#decisions)) keep
  the kit's fonts and built-in icons, so this decision stands.
