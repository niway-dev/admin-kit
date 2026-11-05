---
title: Getting started
description: Install @niway/admin-kit from public npm and check the entry points.
---

`@niway/admin-kit` is published on **public npm** under AGPL-3.0-only. No registry setup or token is needed.

## 1. Install

```bash
bun add @niway/admin-kit better-auth react react-dom
```

`better-auth` is the first supported host. `react` and `react-dom` are only needed for `/react` and `/admin`.

## 2. Entry points

| Import                          | What it is                            |
| ------------------------------- | ------------------------------------- |
| `@niway/admin-kit`              | Core: host adapter, lifecycle, hooks  |
| `@niway/admin-kit/waitlist`     | Waitlist add-on                       |
| `@niway/admin-kit/early-access` | Early-access add-on                   |
| `@niway/admin-kit/client`       | Browser client for the kit's HTTP API |
| `@niway/admin-kit/react`        | React bindings                        |
| `@niway/admin-kit/admin`        | Static admin panel                    |
| `@niway/admin-kit/admin.css`    | Precompiled panel stylesheet          |

The [waitlist](/waitlist/) add-on is available. Early access, the panel and the CLI are still being built.

## Try it locally

The repository includes a playground (TanStack Start + Hono + Drizzle + Better Auth):

```bash
bun install
bun run dev
```

Open http://localhost:3000 and create an account.
