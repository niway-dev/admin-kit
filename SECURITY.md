# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue. Use GitHub's private
vulnerability reporting: the "Report a vulnerability" button under this repository's Security tab.
Include what you did, what you expected and what happened, and the version of `@niway/admin-kit`
and of Better Auth you used.

This is a small project maintained on a best-effort basis, with no response-time guarantee. If a
report is confirmed, the fix is released as a patch and the report is credited, unless you prefer
otherwise.

## Supported versions

Only the latest `0.x` minor of `@niway/admin-kit` receives security fixes. The package is
pre-1.0: upgrade to the latest minor to get a fix.

## What the kit protects, and what the host owns

The kit adds a waitlist, early access, an admin panel and a CLI to an application that already has
its own authentication. Better Auth is the first supported host. These are the boundaries a report
can be measured against:

- **Identity belongs to the host.** The kit matches people to records by email, but treats an
  unverified email as a claim, never as an identity: it links accounts, completes entries and
  auto-approves early access only for users whose email the host reports as verified. Turning
  `requireVerifiedEmail` off moves that trust to you.
- **Admin access is a policy chain.** The admin API resolves the session first (401 without one),
  then evaluates the configured policies. A policy that throws counts as a denial. A chain you
  configure loosely (for example `emailDomains` without verified emails) is your configuration, not a
  kit bug, but a default that is unsafe is a bug.
- **The kit trusts no IP.** It parses no forwarding header. Per-IP rate limits run in the host's
  Better Auth limiter, so they are only as good as the host's `ipAddress` and trusted-proxy
  configuration. The kit's own bounds key on the resource (one row per normalized email), not on the
  caller.
- **Public waitlist responses reveal nothing about other people.** Joining answers the same for a new
  and a known address, and checking a status needs a signed token or the verified owner's session.
  The status token is a read-only bearer credential: keep it out of third-party `Referer` leaks.
- **The CLI writes only inside your project.** Every path it reads or writes resolves inside the
  project root, it shows a diff before each write, never overwrites a file it did not generate, and
  reads no `.env` file or environment variable itself. `--yes` approves only the diffs shown and the one version-pinned process it
  may run.
- **Data stays in your database.** The kit stores its tables in the host's database under its own
  namespace and sends no telemetry.

If you find that one of these does not hold, report it as above.

## Supply chain

Releases are built and published by one GitHub Actions workflow, from the tarball it verified, to
public npm with provenance. You can check that a published version came from this repository with
`npm audit signatures`. Nothing is published from a developer's machine.

## Not in scope

- Vulnerabilities in Better Auth, your database driver or your framework: report them upstream.
- A host that disables the kit's protections on purpose (verified email, rate limiting, admin
  policies) and is then affected by their absence.
- The playground and documentation apps in this repository: they are examples, with development
  credentials, and are not published.
