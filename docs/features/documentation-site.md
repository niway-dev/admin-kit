---
title: Documentation site
description: The landing page and the docs at admin-kit.niway.dev, and how they share one theme on top of Starlight.
lastVerified: 2027-01-01
paths:
  - apps/documentation/astro.config.mjs
  - apps/documentation/src/styles/theme.css
  - apps/documentation/src/styles/docs.css
  - apps/documentation/src/styles/code-themes.mjs
  - apps/documentation/src/components/starlight/PageFrame.astro
  - apps/documentation/src/components/home/Home.astro
  - apps/documentation/src/components/InstallPackages.astro
---

## What it does

A visitor lands on a page that shows what the kit is, then reads the docs in the same design:
black glass, one serif for titles, no color except for warnings and errors. The docs have a dark
and a light theme; the landing page is dark in both.

## How it works

1. `theme.css` holds the design tokens for both themes and maps them to Starlight's `--sl-*`
   variables. `docs.css` styles what Markdown renders. Starlight's own CSS sits in cascade layers,
   so these files win without raising specificity.
2. `astro.config.mjs` replaces nine Starlight components with the ones in `components/starlight/`.
   Search, the table of contents data, the sidebar data and the theme script stay Starlight's.
3. `PageFrame.astro` renders `Home` for the root page and the docs layout for every other page.
4. `index.md` still has the home page's text. Visitors do not see it; `/llms.txt` and
   `/llms-full.txt` are built from it.

## Contracts

- Every command and claim on the landing page exists in the docs or the CLI. Change both together.
- The panel on the landing page is a drawing with sample people, not the real component. It shows
  the planned look of the panel; `packages/admin` has not been restyled yet.
- An element with `data-llms-skip` is left out of the `llms` text files.

## Decisions

- **Starlight stays, with component overrides.** It keeps search, `llms.txt`, the sidebar and
  accessibility work that a custom docs app would have to rebuild.
  _Rejected:_ a separate app for the landing page, which means a second deploy and a second copy
  of the theme.
  _Reopen when:_ a Starlight upgrade breaks several overrides at once.
- **Fonts are served from the site** (`@fontsource-variable/*`), the same families the package uses.
  No request goes to a font provider.
  _Rejected:_ Google Fonts, as the design file links them.
  _Reopen when:_ the kit's typefaces change.
- **The package manager switch is our own element, not Starlight's `Tabs`.** `Tabs` pulls a native
  Markdown parser into the page bundle, and the build of `/llms-full.txt` then fails with "Cannot
  find native binding".
  _Rejected:_ separate code blocks for each package manager.
  _Reopen when:_ `Tabs` works in a page that `starlight-llms-txt` renders.

## Gotchas

- Starlight gives the root `index.md` an empty id, not `index`.
- `starlight-llms-txt` takes only simple selectors in `customSelectors`; a nested one fails the build.
- Our sidebar list ignores Starlight's `badge` and `attrs` on sidebar entries. Add them to
  `SidebarList.astro` before using them in the config.
- The landing page is dark inside a page that may be light. Anything there that reads the theme from
  `<html>` needs pinning, as `DarkCode.astro` does for code blocks. Check the page in both themes.
