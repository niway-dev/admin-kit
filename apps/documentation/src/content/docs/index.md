---
title: Admin Kit
description: Manage users, invitations, waitlists, and early access with one admin panel. Includes backend logic and database migrations.
head:
  - tag: title
    content: 'Admin Kit | User management for your app'
---

**User management, built into your app.** Manage your waitlist, invite users, and grant early access from one panel. Admin Kit includes the backend logic and migrations. Your data stays in your database.

[Get started](/getting-started/), or let a coding agent do it: [Install with an AI agent](/agents/).

## Start with the tools you need

- **[People](/people/)** (experimental): find a user by name or email, check their status, or invite someone new. With the Better Auth admin plugin, you can block an account and end its active sessions.
- **[Waitlist](/waitlist/)**: choose what to ask on your signup form. Review each entry in the panel and decide who gets in.
- **[Early access](/early-access/)**: let signed-in users request a feature. Approve requests, grant access directly, or revoke it later.
- **[Feature flags](/features/)**: define flags in code. Turn a feature on for everyone or choose who gets to try it.

## What comes with each module

- **Admin panel**: mount the panel on a route in your app. It shows the modules you've installed.
- **Backend logic**: add your own fields, actions, and hooks in code.
- **Migrations**: create the tables your modules need in the database you already use.

## Where it runs

- **Better Auth** on a SQL database, the main path: [Getting started](/getting-started/).
- **Convex**, with the `niway-admin-kit-convex` component (experimental) and the panel on Cloudflare Workers or any React app: [Convex](/convex/).
- **Cloudflare Workers with D1**, behind Access (experimental): [the Worker recipe](/providers/#a-cloudflare-worker-with-hono-d1-and-access).
- **Firebase or another backend**: run the kit next to your app as a separate service, see [Where the data lives](/where-data-lives/).

The package is public on npm as `niway-admin-kit`.
