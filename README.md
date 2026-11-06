# Admin Kit (working name)

Opinionated product subsystems every app rebuilds (waitlist, early access, access requests, feedback), shipped as three layers that install together: **admin web panel**, **migrations** and **backend logic**. Data lives in the host app's own database; customization lives in the backend (names, relations, extra fields, actions, hooks).

- First host: Better Auth (plugins), behind a host adapter.
- Private for now: published to GitHub Packages as `@niway/admin-kit`, never to public npm. License: AGPL-3.0-only (may change later).
- Specs: `docs/specs/`. Tracker: Linear project "Admin Kit (working name)", epic NIW2-245.

## Repository layout

| Path                    | What it is                                                           |
| ----------------------- | -------------------------------------------------------------------- |
| `packages/admin-kit`    | The published package `@niway/admin-kit`; tsdown bundles the rest in |
| `packages/core`         | Host adapter, lifecycle, hooks, schema mapping (private)             |
| `packages/waitlist`     | Waitlist add-on (private)                                            |
| `packages/early-access` | Early-access add-on (private)                                        |
| `packages/ui`           | Design system (private)                                              |
| `packages/admin`        | Static admin panel (private)                                         |
| `packages/cli`          | `admin-kit` CLI (private)                                            |
| `apps/documentation`    | Astro Starlight docs                                                 |
| `apps/playground`       | TanStack Start + Hono + Drizzle (SQLite) + Better Auth host app      |

## Develop

```bash
bun install
bun run dev       # playground: http://localhost:3000
bun run verify    # lint, format, build, types, tests: the CI gate
```

**Try it in a real app:** [`examples/tanstack-start`](examples/tanstack-start) installs the packed package into a TanStack Start app (`bun run example:install`).

**Going to production?** Follow the [production checklist](apps/documentation/src/content/docs/production-checklist.md): secrets, trusted origins, rate limiting, CSP, the admin role and more.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).
