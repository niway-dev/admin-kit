# Admin Kit (working name)

Admin Kit gives your app an admin panel for managing users, invitations, waitlists, and early access. Choose the modules you need. Each comes with backend logic and migrations. Data lives in the host app's own database, or in the kit's own when it runs as a [separate service](https://admin-kit.niway.dev/where-data-lives/); customization lives in the backend (names, relations, extra fields, actions, hooks).

- [People](https://admin-kit.niway.dev/people/) (experimental): the app's accounts and invitations.
- [Waitlist](https://admin-kit.niway.dev/waitlist/): signup form, review and approval.
- [Early access](https://admin-kit.niway.dev/early-access/): requests, grants and revocation per feature.
- [Feature flags](https://admin-kit.niway.dev/features/): flags declared in code.
- [Feedback](https://admin-kit.niway.dev/feedback/): moderated ideas and votes.

- First host: Better Auth (plugins), behind a host adapter. [Convex](https://admin-kit.niway.dev/convex/) has its own component, `niway-admin-kit-convex` (experimental).
- Public on npm as `niway-admin-kit` and `niway-admin-kit-convex`, under Apache-2.0.
- Docs: https://admin-kit.niway.dev. For coding agents: [install guide](https://admin-kit.niway.dev/agents/) and the skill in [`skills/admin-kit`](skills/admin-kit/SKILL.md).
- Specs: `docs/specs/`. Tracker: Linear project "Admin Kit (working name)", epic NIW2-245.

## Repository layout

| Path                    | What it is                                                          |
| ----------------------- | ------------------------------------------------------------------- |
| `packages/admin-kit`    | The published package `niway-admin-kit`; tsdown bundles the rest in |
| `packages/convex`       | The published package `niway-admin-kit-convex`, a Convex component  |
| `packages/core`         | Host adapter, lifecycle, hooks, schema mapping (private)            |
| `packages/waitlist`     | Waitlist add-on (private)                                           |
| `packages/early-access` | Early-access add-on (private)                                       |
| `packages/features`     | Feature flags add-on (private)                                      |
| `packages/people`       | People add-on, experimental (private)                               |
| `packages/feedback`     | Feedback inbox and votes add-on (private)                           |
| `packages/ui`           | Design system (private)                                             |
| `packages/admin`        | Static admin panel (private)                                        |
| `packages/cli`          | `admin-kit` CLI (private)                                           |
| `apps/documentation`    | Astro Starlight docs, deployed to admin-kit.niway.dev               |
| `apps/playground`       | TanStack Start + Hono + Drizzle (SQLite) + Better Auth host app     |

## Develop

```bash
bun install
bun run dev       # playground: http://localhost:3000
bun run verify    # lint, format, build, types, tests: the CI gate
```

**Try it in a real app:** [`examples/tanstack-start`](examples/tanstack-start) installs the packed package into a TanStack Start app (`bun run example:install`).

**Going to production?** Follow the [production checklist](apps/documentation/src/content/docs/production-checklist.md): secrets, trusted origins, rate limiting, CSP, the admin role and more.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).
