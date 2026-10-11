---
title: Getting started
description: Install the private package from GitHub Packages and check the entry points.
---

`@niway/admin-kit` is published to **GitHub Packages**, not to public npm.

## 1. Point the scope at GitHub Packages

Create a token with the `read:packages` scope, then add this to your project's `.npmrc`:

```ini
@niway:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

## 2. Install

```bash
bun add @niway/admin-kit better-auth react react-dom
```

`better-auth` is the first supported host. `react` and `react-dom` are only needed for `/react` and `/admin`.

## 3. Entry points

| Import                          | What it is                            |
| ------------------------------- | ------------------------------------- |
| `@niway/admin-kit`              | Core: host adapter, lifecycle, hooks  |
| `@niway/admin-kit/waitlist`     | Waitlist add-on                       |
| `@niway/admin-kit/early-access` | Early-access add-on                   |
| `@niway/admin-kit/client`       | Browser client for the kit's HTTP API |
| `@niway/admin-kit/react`        | React bindings                        |
| `@niway/admin-kit/admin`        | Static admin panel                    |
| `@niway/admin-kit/admin.css`    | Precompiled panel stylesheet          |

The [waitlist](/waitlist/) and [early access](/early-access/) add-ons and the [admin panel](/admin-panel/) are available. The panel does not list early-access entries yet; manage them through the HTTP API for now. The CLI is still being built.

## Try it locally

The repository includes a playground (TanStack Start + Hono + Drizzle + Better Auth):

```bash
bun install
bun run dev
```

Open http://localhost:3000 and create an account.
