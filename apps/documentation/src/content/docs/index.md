---
title: Admin Kit
description: Opinionated product subsystems every app rebuilds, shipped as an admin panel, migrations and backend logic.
head:
  - tag: title
    content: 'Admin Kit: waitlist, early access and feature flags, already built'
---

Admin Kit packages the product subsystems every app ends up rebuilding (waitlist, early access, feature flags) as three layers that install together:

- an **admin web panel**, the same for everyone;
- **migrations** for the tables the add-ons need;
- **backend logic**, where all customization lives: table and field names, relations, extra typed fields, hooks and admin actions.

Data stays in your own database. Better Auth is the first supported host. If your app is on Convex, Firebase or another backend, run the kit next to it as a separate service: see [Where the data lives](/where-data-lives/).

The package is public on npm. Start with [Getting started](/getting-started/), or let a coding agent do it: [Install with an AI agent](/agents/).
