---
name: admin-kit
description: Add user management (People: accounts, status, invitations), a waitlist, early access or feature flags with an admin panel to an app, using the niway-admin-kit npm package. Use when the user asks for an admin panel to manage users, invite or block accounts, a waitlist, beta or early-access requests, feature flags, "admin kit", "agrega una lista de espera" or "ponle el admin kit".
---

# Add Admin Kit to a project

`niway-admin-kit` adds People (accounts, status and optional invitations), a waitlist, early access and feature flags to an existing app: backend, tables in the app's own database, and an admin panel at `/admin`.

1. Fetch https://admin-kit.niway.dev/agents/ and follow it. It says which setup fits the project, the steps, and the checks that mean "done". If the site does not answer, read the same page in the repository: https://github.com/niway-dev/admin-kit/blob/main/apps/documentation/src/content/docs/agents.md
2. For an option that page does not cover, search https://admin-kit.niway.dev/llms-full.txt instead of guessing an API.

Rules that hold even before reading it:

- The package is `niway-admin-kit`. Never install or run `admin-kit`; that name is not ours on npm.
- Use the database and auth the project already has. Do not add new ones for the kit. Convex has an experimental in-app adapter (`niway-admin-kit/adapters/convex`); for Firebase or another unsupported database (or if the user wants Convex apart), propose the separate service in https://admin-kit.niway.dev/where-data-lives/ and wait for the user's yes.
- Do not write a user list, invitation flow, waitlist, approval flow or its panel by hand when the kit covers it.
- Report it as working only after `bunx niway-admin-kit doctor --url <origin>` exits 0 and one test entry was approved in the panel. `doctor` does not cover a separate service: run the "Before you ship" list of its guide instead.
