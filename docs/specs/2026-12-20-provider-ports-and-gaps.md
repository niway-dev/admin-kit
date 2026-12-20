# Provider Ports Architecture and Worker Spike Gaps

> **Proposed design spec, awaiting owner approval.** Design only; no code changes in this PR.
> Path: `docs/specs/2026-12-20-provider-ports-and-gaps.md` · Date: 2026-12-20 ·
> Builds on: `docs/specs/NIW2-655-ak-18-ports.md` (AK-18), `docs/specs/NIW2-308-ak-14-data-model.md` (AK-14), `docs/specs/NIW2-653-ak-16-access-policies.md` (AK-16) ·
> Related ADRs: `0502`, `0504`, `0505`, `0601`, `0801`

## One-minute block

### Summary

A spike in a Cloudflare Worker host behind Access proved `@niway/admin-kit` runs unchanged inside a Cloudflare Worker (Hono) with Better Auth on D1 behind Cloudflare Access. Using the waitlist + Early Access operator panel as the proving ground surfaced five concrete product gaps and four related code gaps that block that host's production panel and limit the kit's reusability across hosts.

This design splits the work into **two ordered tracks**:

1. **Track 1 — Worker-host-first gaps (Units U1–U4, additive on today's Better Auth plugins):** server-only fields (`input: false`) with safe write-back from hooks/actions (`ctx.patch`), persisted hook outcomes with a manual admin retry path and idempotency contract (reopening ADR 0504's narrow "no retry" boundary without building a queue), configurable batch limits (`maxBatchSize`) with panel auto-chunking, and rate-limit IP header hardening plus Cloudflare Workers ergonomics (`access` parity across all add-ons, Web Crypto in `policies.ts`, `ipAllowlist` edge-header mode, and CLI `doctor` checks).
2. **Track 2 — Provider-based hexagonal architecture (Units U5–U12):** implements NIW2-655's four ports (`IdentityPort`, `StorePort`, `TransportPort`, `SchemaPort`) and adds the three ports the spike required — **`EmailPort`** (Resend, Cloudflare Email Sending, SMTP), **`CaptchaPort`** (Turnstile, Better Auth passthrough), and **`RateLimitPort`** (reopening the [rate-limiting](../features/rate-limiting.md) second-host condition) — plus an **External Identity adapter** (verified Cloudflare Access JWT with `composeIdentity` so operators need no second login). Better Auth remains the complete, behaviour-preserving first-class adapter; a minimal **bare Hono + Drizzle/D1 + Cloudflare Access** adapter ships as proof that the ports are real and zero `better-auth` code is required.

### Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                     | Why                                                                                                                                                                                                                            | ADR / Spec                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| D1  | Add `input?: boolean` (default `true`) to `FieldDef`; `input: false` marks a field server-only (rejected on public `join`/`request` with `400`, omitted from `/waitlist/fields`, shown in panel & CSV). Reject `input: false` + `required: true` at construction. Add scoped `ctx.patch()` on `HookContext`.                                                 | Hosts need per-entry operator state (`inviteSentAt`, `emailSent`, `lastError`) visible as panel columns without public callers forging them, and hooks/actions currently have no kit-level way to write back to the entry.     | Extends `fields.ts`           |
| D2  | Track latest hook execution on entry models (`lastHookName`, `lastHookStatus`, `lastHookError`, `lastHookAt`, `lastHookAttempts`), return `HookOutcome` from `fireHook`, report `hookFailures` in `DecisionResult`, and add `POST /<addon>/retry-hook` (single & bulk) with deterministic `ctx.event.id`.                                                    | Swallowed `onApprove` failures leave entries `approved` with no trace and `409 ENTRY_NOT_PENDING` on re-approve. Entry-level columns give O(1) panel badges and filtering without waiting for the full `ak_audit_log` rewrite. | Reopens ADR 0504 narrow scope |
| D3  | Make bulk cap configurable via `maxBatchSize` (default `100`, valid `1..500`, validated at construction), exposed in `/<addon>/config`, enforced on all bulk/action/retry endpoints; panel auto-chunks selections above `maxBatchSize`.                                                                                                                      | Hardcoded `500` runs ~1,500 sequential queries per request (audit S9), hitting Cloudflare Workers subrequest/latency limits. Auto-chunking keeps operator UX intact while letting hosts pick e.g. `25` or `50`.                | Closes audit S9 / NIW2-303 Q7 |
| D4  | Keep the [rate-limiting](../features/rate-limiting.md) boundary (kit never blindly parses `x-forwarded-for`). Close enforcement gaps: one-time Better Auth `init` warning when `rateLimit` runs without `ipAddressHeaders`/`trustedProxies`, CLI `doctor` check, early-access `rateLimit` rules (audit S12), `ipAllowlist({ edgeHeader })`, and mandatory `clientIp` on non-Better-Auth transports. | Documentation alone did not prevent default `x-forwarded-for` spoofing behind Cloudflare, and `policies.ipAllowlist` currently requires a TCP peer IP that Cloudflare Workers do not expose.                                   | Extends rate limiting / ADR 0601 |
| D5  | Define **seven** core ports in `packages/core/src/ports.ts`: `IdentityPort` (including user lookup methods), `StorePort`, `TransportPort`, `SchemaPort`, `EmailPort`, `CaptchaPort`, and `RateLimitPort`. Route schemas use Standard Schema v1 (satisfied natively by Zod 4).                                                                                | NIW2-655's four ports leave email, captcha, rate limiting, and user-table lookups coupled to Better Auth. Moving `findUserById`/`findUserByEmail` onto `IdentityPort` lets external-identity hosts run without a `user` table. | Extends NIW2-655 / ADR 0801   |
| D6  | Ship first-party thin, zero-Node-dep adapters for **Cloudflare Access JWT** (`verify` via Web Crypto JWKS + `composeIdentity`), **Email** (Resend via `fetch`, Cloudflare `SEND_EMAIL` binding, host-provided SMTP transport), and **Captcha** (Turnstile via `fetch`, Better Auth passthrough).                                                             | All three are small (~80–150 LOC each), run natively on Cloudflare Workers and Node/Bun, and avoid pulling heavy vendor SDKs into `@niway/admin-kit`.                                                                          | New                           |
| D7  | Ship one minimal second host adapter — **Hono (`TransportPort`) + Drizzle SQLite/D1 (`StorePort` + `SchemaPort`)** — alongside Better Auth, and mark `better-auth`, `react`, `react-dom`, `hono`, `drizzle-orm` as optional peers in `peerDependenciesMeta`.                                                                                                 | Proves ports work end-to-end without `better-auth` installed and directly matches the Worker + D1 runtime of the first consumer. Existing Better Auth factories (`waitlist()`, `earlyAccess()`, `features()`) remain 100% behaviour-preserving.  | Amends NIW2-655 D3 / ADR 0801 |
| D8  | Split Better Auth runtime code out of `@niway/admin-kit` root eager imports (`@admin-kit/core/adapters/better-auth`), enforce oxlint `no-restricted-imports` forbidding `better-auth` outside `adapters/better-auth*.ts`, and replace `node:crypto` in `policies.ts` with Web Crypto.                                                                        | Today `packages/core/src/index.ts:2` eagerly imports `better-auth/api`, crashing any non-Better-Auth host at module load, and `policies.ts:1` imports `node:crypto`.                                                           | NIW2-655 D5 + Edge safety     |

### Open questions for the owner

1. **Hook outcome storage vs `ak_audit_log` (ADR 0505):** Should Track 1 add the 5 nullable `lastHook*` columns directly on `waitlistEntry` / `earlyAccess` (fast, O(1) list badges, small migration), or wait to implement the full `ak_audit_log` table from NIW2-308? _Recommend: add the `lastHook*` columns in Track 1 (U2) so the first consumer's panel ships immediately; when `ak_audit_log` lands later, it appends full history while the columns stay as the fast latest-state projection._
2. **Default `maxBatchSize`:** Lower the default from `500` to `100` (with hosts able to set `1..500`, e.g. `25` on Workers) or keep `500` for strict compatibility? _Recommend: `100` (no existing unit test asserts `500`, matches NIW2-303 Q7, safer default for serverless hosts, and panel auto-chunks seamlessly above it)._
3. **Waitlist / Early Access `hookStatus` filter in `/list`:** Should `GET /waitlist/list` and `GET /early-access/list` also accept `?hookStatus=failed` in U2 so operators can one-click filter to failed deliveries? _Recommend: yes — trivial filter on `lastHookStatus`, huge operational value._
4. **Root export `@niway/admin-kit` backwards compatibility for `betterAuthHost`:** Moving `better-auth` runtime imports out of `packages/core/src/index.ts` is required so non-Better-Auth hosts don't crash on import, which changes `@niway/admin-kit` if anyone imported `betterAuthHost` from the root (pre-1.0, unpublished today). Should `betterAuthHost` live solely at `@niway/admin-kit/adapters/better-auth` before the first npm release, or stay re-exported from `@niway/admin-kit/better-auth`? _Recommend: move to `@niway/admin-kit/adapters/better-auth` (with `@niway/admin-kit/waitlist` etc. continuing to export the Better Auth plugin factories as before, or adding `@niway/admin-kit/waitlist/definition` for host-neutral definitions)._
5. **Cloudflare Access `role` mapping default:** Should `createCloudflareAccessIdentity` treat any verified Access JWT user as an authenticated `HostUser` only (requiring an explicit `access` policy like `policies.emailDomains` or `policies.custom`), or allow an optional `mapUser` callback to grant `role: 'admin'`? _Recommend: authenticated `HostUser` with `emailVerified: true` and `claims` populated by default, plus optional `mapUser(claims)` — so access policy evaluation stays explicit and fail-closed._

### Out of scope

- Building Clerk, Auth0, Supabase Auth, Next.js, Fastify, or Prisma store adapters (follow-ups once a real host asks).
- Background job queues, cron relays, scheduled automatic hook retries, or webhook delivery (per ADR 0504: hosts with queues enqueue from inside hooks using `ctx.event.id`; the kit provides synchronous manual operator retry only).
- Full NIW2-308 data-model rewrite (`ak_` table prefix, polymorphic `subjectId`, `before*` veto hooks, `ak_audit_log` table) — Track 1 is designed to remain compatible with it without blocking the first consumer on a breaking migration.
- CLI scaffolding (`admin-kit init` / `add`) for non-Better-Auth hosts (follow-up after Track 2 proves the Hono + Drizzle adapter).

---

## Context: why now

The first consumer, a Cloudflare Worker host behind Access, is building its waitlist and Early Access operator panel on `@niway/admin-kit`, deployed on **Cloudflare Workers (Hono)** with **Better Auth on D1**, sitting behind **Cloudflare Access**. A spike proved `@niway/admin-kit` runs unchanged in that runtime.

The waitlist is not a release blocker for that host — it is the **proving ground** to make `@niway/admin-kit` a genuinely reusable, provider-based subsystem library where **identity/auth**, **database store**, **HTTP transport** (Better Auth vs bare Hono), **email**, and **captcha** can be swapped cleanly without rewriting add-ons.

---

## Problem and verified code evidence

Every gap below was verified directly against `origin/main` (commit `08158d0`).

### Gap 1: No server-only fields, and hooks/actions cannot write back to the entry

- **Evidence (schema & validation):**
  - `packages/core/src/fields.ts:23-31`: `FieldDef` only accepts `{ type, required?, label?, references? }` — there is no `input?: boolean` flag.
  - `packages/core/src/fields.ts:59-71`: `DbField` types `input: true` as a literal and `toDbField()` hardcodes `input: true`.
  - `packages/core/src/fields.ts:175-196`: `untrustedInputFields()` and `untrustedFieldsShape()` only filter/reject fields with `def.references`. Any non-reference `additionalFields` entry is accepted on `POST /waitlist/join` (`packages/waitlist/src/plugin.ts:78-86, 185-189`) and `POST /early-access/request` (`packages/early-access/src/plugin.ts:162-167, 218`), and published by `GET /waitlist/fields` (`packages/waitlist/src/plugin.ts:234-236`) so `<WaitlistForm />` (`packages/ui/src/components/waitlist-form.tsx:109, 186-195`) renders an input for it.
  - `packages/core/src/fields.ts:199-207`: `assertNoRequiredReferences()` does not guard against a non-input required field.
- **Evidence (sub-gap — write-back from hooks/actions):**
  - `packages/core/src/hooks.ts:3-7`: `HookContext` is `{ request: Request | null; logger: Logger }`.
  - `packages/core/src/actions.ts:8-13`: `AdminAction.handler` receives `(entry, ctx: HookContext)`.
  - Even after adding `input: false` columns (e.g. `inviteSentAt`, `emailSent`, `lastError`), a host's `onApprove` hook or custom admin action has **no way** to update those columns through the kit — it must bypass `StorePort` and talk directly to its raw DB table, breaking column-rename abstraction and portability.

### Gap 2: Hook failures are swallowed with no trace and no retry path

- **Evidence:**
  - `packages/core/src/hooks.ts:25-37`: `fireHook()` wraps `await hook(payload, ctx)` in `try / catch`, calls `ctx.logger.error(...)`, and returns `Promise<void>`.
  - Call sites in `packages/waitlist/src/service.ts`: `join` (line `153`), `decide` (lines `261-267`), `userSignedUp` (line `300`).
  - Call sites in `packages/early-access/src/service.ts`: `request` (lines `177-180`), `decide` (lines `270-271`), `grant` (lines `335-337`).
  - Call sites in `packages/features/src/service.ts`: `setState` (line `225`), `grant` (line `284`), `revoke` (line `307`), `optIn` (lines `337`, `370`).
  - `packages/waitlist/src/service.ts:63-69` and `packages/early-access/src/service.ts:61-67`: `DecisionResult` is `{ updated, skipped, notFound }` — it carries no hook failure information.
  - `packages/admin/src/waitlist-section.tsx:274-288, 301-306` and `packages/admin/src/early-access-section.tsx:290-299, 316-321`: the admin panel displays a green `"Approved"` toast even when `onApprove` threw.
  - `packages/waitlist/src/plugin.ts:116-119` and `packages/early-access/src/plugin.ts:149-156`: once an entry moves to `approved`, trying to approve it again returns `409 Conflict` (`ENTRY_NOT_PENDING` / `ENTRY_WRONG_STATUS`), leaving the operator with zero built-in recovery path.
- **ADR relationship:** `docs/adr/0504-host-methods-context-and-veto.md:96-100` explicitly set a reopen condition for retries when a real host without a queue needs delivery recovery. The first consumer's Worker deployment hits this condition.

### Gap 3: Deep Better Auth coupling and missing provider ports

- **Evidence (runtime & type coupling):**
  - `packages/core/src/index.ts:2` eagerly re-exports `./better-auth`, which has a top-level value import `import { APIError, getAuthoritativeSessionFromCtx, getSessionFromCtx } from 'better-auth/api'` (`packages/core/src/better-auth.ts:2`). Importing `@niway/admin-kit` without `better-auth` installed fails at module evaluation time.
  - Every add-on is a Better Auth plugin by construction:
    - `packages/waitlist/src/plugin.ts:22-23, 127-319` (`createAuthEndpoint`, `mergeSchema`, `init(authContext)`, `rateLimit`)
    - `packages/early-access/src/plugin.ts:21-22, 181-351` (`createAuthEndpoint`, `mergeSchema`, `init(context)`)
    - `packages/features/src/plugin.ts:12-13, 136-280` (`createAuthEndpoint`, `mergeSchema`, `init(context)` reaching into `context.options.plugins` at lines `157-159` for early-access read-through)
  - Every add-on's `model.ts` imports `BetterAuthCtx` for `options.isAdmin`: `packages/waitlist/src/model.ts:4, 81`, `packages/early-access/src/model.ts:5, 115`, `packages/features/src/model.ts:1, 81`.
  - Every add-on's `client.ts` imports `BetterAuthClientPlugin` from `better-auth`: `packages/waitlist/src/client.ts:7`, `packages/early-access/src/client.ts:7`, `packages/features/src/client.ts:2`.
  - `packages/early-access/src/service.ts:204, 288` and `packages/features/src/service.ts:241, 444` query `host.store(ctx, 'user')` directly, assuming a Better Auth `user` table exists in the same database.
  - `packages/admin-kit/package.json:93-97` declares `better-auth`, `react`, and `react-dom` as non-optional `peerDependencies` (no `peerDependenciesMeta`).
  - No `EmailPort`, `CaptchaPort`, `RateLimitPort`, or External Identity (Cloudflare Access JWT) adapter exists anywhere in `packages/*`.

### Gap 4: Hardcoded batch limit of 500

- **Evidence:**
  - `packages/waitlist/src/plugin.ts:33, 39, 103, 289-317`: `const MAX_IDS = 500` hardcoded in `idsSchema`, applied to `/waitlist/bulk-approve`, `/waitlist/bulk-reject`, `/waitlist/run-action`.
  - `packages/early-access/src/plugin.ts:34, 37, 136, 312-349`: `const MAX_IDS = 500` hardcoded in `idsSchema`, applied to `/early-access/bulk-approve`, `/early-access/bulk-reject`, `/early-access/bulk-revoke`, `/early-access/run-action`.
  - `packages/waitlist/src/service.ts:241-268` and `packages/early-access/src/service.ts:250-272`: `decide()` runs 3 sequential queries (`findOne`, `updateWhere`, `findOne`) plus an awaited hook per ID (~1,500 sequential queries for 500 IDs, audit S9). On Cloudflare Workers + D1 + upstream API calls inside `onApprove`, a 500-ID batch easily exceeds subrequest limits (50 on Free, 1,000 on Paid) and wall-clock timeouts.
  - `packages/waitlist/src/plugin.ts:240-245` and `packages/early-access/src/plugin.ts:233-239`: `/config` does not expose the batch cap, so the admin panel (`packages/admin/src/waitlist-section.tsx:268-274`, `packages/admin/src/early-access-section.tsx:283-290`) sends arbitrary selections in one request and only discovers the limit via a `400` response.

### Gap 5: Rate-limit IP header enforcement and edge IP ergonomics

- **Evidence:**
  - `apps/documentation/src/content/docs/production-checklist.md:89-103` already documents `advanced.ipAddress.ipAddressHeaders: ['cf-connecting-ip']` for Cloudflare, and the rate-limiting ADR (since migrated into `docs/features/rate-limiting.md`) planned a CLI `doctor` check — **never implemented** before U4: `packages/cli/src/doctor.ts` has zero checks for `rateLimit` or `ipAddressHeaders` / `trustedProxies`.
  - `packages/waitlist/src/plugin.ts:145-171` and `packages/features/src/plugin.ts:152-179` emit no startup warning when Better Auth's rate limiter runs with the default `x-forwarded-for` (no `ipAddressHeaders` and no `trustedProxies`).
  - `packages/core/src/policies.ts:274-317`: `policies.ipAllowlist` mandates both a non-empty `trustedProxies` list (line `278`) and an `ipResolver` returning the direct TCP peer (line `282`), then reads `x-forwarded-for` (line `299`). On Cloudflare Workers there is no TCP peer IP on `Request` — only the edge-injected single-value `cf-connecting-ip` header — forcing hosts into awkward dummy-proxy workarounds.

### Additional gaps found during code verification

- **Gap A — `access` policy parity missing on `earlyAccess` and `features`:** `packages/waitlist/src/plugin.ts:63-68` accepts `options.access` (ADR 0601), but `packages/early-access/src/plugin.ts:85` (`model.ts:115`) and `packages/features/src/plugin.ts:92` (`model.ts:81`) only accept `isAdmin` / `adminRoles`. `packages/cli/src/doctor.ts:197` also only scans for `isAdmin|adminRoles` and misses `access:`.
- **Gap B — `node:crypto` in `packages/core/src/policies.ts`:** Line `1` imports `createHash, timingSafeEqual` from `node:crypto` and line `332` uses `Buffer.from(...)`, unlike `packages/core/src/token.ts:5` which uses pure Web Crypto (`crypto.subtle`). On Cloudflare Workers without `nodejs_compat`, `policies.ts` fails to load.
- **Gap C — Early Access lacks `rateLimit` rules (audit S12):** `packages/early-access/src/plugin.ts` declares no `rateLimit` array, unlike `waitlist` (`plugin.ts:133-139`) and `features` (`plugin.ts:142-150`), leaving the [rate-limiting](../features/rate-limiting.md) per-IP rules unimplemented for early access.
- **Gap D — Consumption / packaging gap (cross-reference):** Installing from git has no `dist/` or `LICENSE` (`packages/admin-kit/tsdown.config.ts:45`), and `npm pack` leaves `"zod": "catalog:"` and `catalog:` peers unresolved (`packages/admin-kit/package.json:66, 94-96`). Covered in detail by [`docs/specs/2026-12-20-first-npm-release.md`](./2026-12-20-first-npm-release.md).

---

## Detailed Design

### Part 1: Worker-Host-First Gaps (Track 1)

#### 1.1 Server-only fields (`input: false`) and scoped `ctx.patch()`

1. **Field declaration (`packages/core/src/fields.ts`):**

   ```ts
   export type FieldDef<T extends FieldType = FieldType> = {
     type: T
     /** A required field must be present on join/request. Default: optional. */
     required?: boolean
     /**
      * Whether untrusted callers (public join / user request) may set this field.
      * Set `false` for server-only state columns written from hooks or admin actions
      * (e.g. `inviteSentAt`, `emailSent`, `lastError`). Default: `true`.
      */
     input?: boolean
     /** Shown as the column header in the panel. Defaults to the field name. */
     label?: string
     /** Points the field at a host model id, e.g. `{ model: 'organization' }`. */
     references?: FieldReference
   }
   ```

   - `DbField.input` widens from `true` to `boolean`. `toDbField(def)` emits `input: def.input !== false`.
   - `untrustedInputFields(fields)` filters `([, def]) => !def.references && def.input !== false`.
   - `untrustedFieldsShape(fields)` emits:
     - for `def.references`: existing `z.never({ error: '${name} references another record and cannot be set by this request' }).optional()`
     - for `def.input === false`: `z.never({ error: '${name} is server-only and cannot be set by this request' }).optional()`
   - Construction-time validation `assertValidAdditionalFields(fields, endpoint)` (replacing or extending `assertNoRequiredReferences`): throws if `(def.references || def.input === false) && def.required === true`, because untrusted inserts (`join` / `request`) cannot supply the column and `FieldDef` does not declare DB defaults.
   - `FieldDescriptor` adds `input: boolean` (`describeFields` sets `input: def.input !== false && !def.references`).
   - Behavior per endpoint:
     - `POST /waitlist/join` & `POST /early-access/request`: reject any `input: false` field with `400`.
     - `GET /waitlist/fields`: already calls `describeFields(untrustedInputFields(additionalFields))` (`packages/waitlist/src/plugin.ts:235`), so `<WaitlistForm />` automatically omits server-only fields.
     - `GET /waitlist/config` & `GET /early-access/config`: continue returning all `additionalFields` (now including `input: false`), so the panel table, detail drawer, sorting (`sortable` list), and CSV export automatically render server-only columns.
     - `POST /early-access/grant` (admin endpoint): accepts `input: false` fields as optional overrides (using `additionalFieldsValidator(additionalFields)` where `input: false` fields are already non-required).

2. **Safe write-back from hooks and actions (`HookContext.patch`):**
   - Extend `HookContext` in `packages/core/src/hooks.ts`:
     ```ts
     export type HookContext<Patch extends Record<string, unknown> = Record<string, unknown>> = {
       request: Request | null
       logger: Logger
       /**
        * Updates `additionalFields` on the current entry through the host's StorePort.
        * Keys outside the add-on's declared `additionalFields` are rejected at runtime
        * (base fields such as `status`, `email`, `id` cannot be mutated here).
        */
       patch?: (values: Partial<Patch>) => Promise<void>
       /** Deterministic idempotency metadata for this hook invocation (added in U2). */
       event?: HookEvent
     }
     ```
   - `WaitlistHooks<Entry, F>` and `EarlyAccessHooks<Entry, F>` parameterize `HookContext<InferFields<F>>` (with default `Record<string, unknown>` so existing untyped callbacks remain source-compatible).
   - Inside `createWaitlistService` and `createEarlyAccessService`, `hookCtx(ctx, entryId)` builds a `patch(values)` closure that:
     1. Validates every key in `values` is a declared `additionalFields` key (throws `Error` on reserved/unknown key — prevents hooks from mutating `status` or bypassing lifecycle CAS).
     2. Validates each value against `fieldValidator(def)` (allowing `null` to clear optional fields).
     3. Calls `entries.updateWhere([{ field: 'id', value: entryId }], sanitized)`.
   - Also works identically inside `AdminAction.handler(entry, ctx)` (e.g. a custom "Resend invite" action updating `inviteSentAt` and clearing `lastError`).

#### 1.2 Hook outcome recording, surface, manual retry, and idempotency contract

1. **Core hook runner (`packages/core/src/hooks.ts`):**

   ```ts
   export type HookOutcome = { ok: true } | { ok: false; error: string }

   export type HookEvent = {
     /** Stable deterministic idempotency key: `<addon>:<entryId>:<hookName>`. */
     id: string
     /** Hook name, e.g. `onApprove`, `onJoin`. */
     hook: string
     /** 1 for the initial transition invocation; 2, 3, ... on operator retries. */
     attempt: number
     /** True when triggered by `retry-hook`, false on initial transition. */
     isRetry: boolean
   }
   ```

   - `fireHook()` catches any error, logs `ctx.logger.error(...)`, never rethrows, and returns:
     - `{ ok: true }` if the hook is undefined or resolved,
     - `{ ok: false, error: sanitizeHookError(error) }` where `sanitizeHookError` extracts `error instanceof Error ? error.message : String(error)`, strips stack traces/newlines, and truncates to 500 chars.
   - Note: `fireHook` only records a hook run when the host actually registered a handler (`hook !== undefined`). If no hook is configured, the entry's `lastHook*` fields remain `null` (avoiding meaningless writes).

2. **Persisted hook state on Waitlist and Early Access entries:**
   Add five nullable/defaulted base columns to `waitlistEntry` (`packages/waitlist/src/model.ts`) and `earlyAccess` (`packages/early-access/src/model.ts`):
   - `lastHookName: string | null` (`input: false`)
   - `lastHookStatus: 'ok' | 'failed' | null` (`input: false`, `index: true`)
   - `lastHookError: string | null` (`input: false`)
   - `lastHookAt: Date | null` (`input: false`)
   - `lastHookAttempts: number` (`required: true`, `defaultValue: 0`, `input: false`)

   Add all five names to `BASE_FIELDS` / `EARLY_ACCESS_BASE_FIELDS` (so user `additionalFields` cannot collide with them).
   - After `fireHook()` finishes in `join`, `decide`, `userSignedUp`, `request`, `grant`:
     - If a handler was registered, persist `{ lastHookName, lastHookStatus: outcome.ok ? 'ok' : 'failed', lastHookError: outcome.ok ? null : outcome.error, lastHookAt: new Date(), lastHookAttempts: attempt }` via `entries.updateWhere([{ field: 'id', value: entry.id }], ...)` inside a `try/catch` (logging a warning if the metadata write itself fails, never failing the HTTP response).
     - Refresh the returned entry object in `DecisionResult.updated` so the caller immediately sees the updated `lastHook*` fields (and any `ctx.patch()` writes made by the hook!).

3. **API response & retry endpoint:**
   - `DecisionResult` adds `hookFailures: { id: string; hook: string; error: string }[]` (empty array when all hooks succeed; strictly additive).
   - Single decision endpoints (`/waitlist/approve`, `/waitlist/reject`, `/early-access/approve`, `/early-access/reject`, `/early-access/revoke`, `/early-access/grant`) return `{ entry, ...(hookFailure ? { hookError: hookFailure.error } : {}) }`.
   - `GET /waitlist/list` and `GET /early-access/list` accept optional query param `hookStatus: z.enum(['ok', 'failed']).optional()`.
   - New admin-only endpoint `POST /waitlist/retry-hook` and `POST /early-access/retry-hook`:
     - Body: `{ ids: z.array(z.string().min(1)).min(1).max(maxBatchSize) }`.
     - For each unique `id`:
       1. Load entry; if missing, record `{ id, ok: false, error: 'Entry not found' }`.
       2. Require `entry.lastHookStatus === 'failed'` and `entry.lastHookName` is a valid registered hook on this add-on; otherwise record `{ id, ok: false, error: 'No failed hook to retry' }` (prevents accidentally re-firing succeeded hooks!).
       3. Reconstruct payload **without** changing `entry.status`:
          - `waitlist`: `onJoin` re-mints a fresh `statusToken`; `onApprove` / `onReject` pass `{ entry, actor }`; `onComplete` loads the linked user by `entry.userId` (failing gracefully if user was deleted).
          - `early-access`: `onRequest` loads `user` by `entry.userId`; `onApprove` / `onReject` / `onRevoke` pass `{ entry, actor }`.
       4. Call `fireHook` with `event: { id: '${addon}:${entry.id}:${hookName}', hook: hookName, attempt: entry.lastHookAttempts + 1, isRetry: true }`.
       5. Persist updated `lastHookStatus`, `lastHookError`, `lastHookAt`, `lastHookAttempts`.
       6. Return `{ results: { id: string; hook?: string; ok: boolean; error?: string }[] }`.
     - **Concurrency guard:** Compare-and-set `lastHookAttempts` (or accept optimistic single-operator retry; note that deterministic `ctx.event.id` protects upstream providers even if two admins click Retry simultaneously).

4. **Admin panel UI (`packages/admin`):**
   - When `row.lastHookStatus === 'failed'`, render a compact warning indicator next to the status badge in `WaitlistSection` and `EarlyAccessSection` (and show `lastHookName`, `lastHookError`, `lastHookAt`, `lastHookAttempts` in the detail `Drawer`).
   - Add a `"Retry hook"` button in the detail drawer (and row actions / bulk toolbar when any selected row has `lastHookStatus === 'failed'`).
   - Update `approveOne` and `run` toast handling: when `hookError` or `hookFailures.length > 0` is returned, show a `warning` toast (`"Approved, but onApprove hook failed: <error>"`) instead of a pure green success toast.
   - Add en/es i18n strings in `packages/ui/src/i18n.ts`.

5. **Idempotency guidance (for hosts implementing hooks):**
   Document three explicit rules in `apps/documentation/src/content/docs/waitlist.md` and `early-access.md`:
   - **Rule 1 — Pass `ctx.event.id` as the upstream idempotency key:** e.g. `ctx.email.send({ ..., idempotencyKey: ctx.event.id })` or `Idempotency-Key: ${ctx.event.id}` on upstream API calls. Because `ctx.event.id` is `<addon>:<entry.id>:<hookName>`, it is identical on initial run and every retry.
   - **Rule 2 — Checkpoint multi-step hooks in `input: false` fields:** If `onApprove` calls an upstream provisioning API _and_ sends an email:
     ```ts
     async onApprove({ entry }, ctx) {
       if (!entry.inviteCreatedAt) {
         await hostApi.createInvite(entry.email, { idempotencyKey: `${ctx.event!.id}:invite` })
         await ctx.patch!({ inviteCreatedAt: new Date() })
       }
       if (!entry.emailSentAt) {
         await ctx.email!.send({ to: entry.email, subject: '...', idempotencyKey: `${ctx.event!.id}:mail` })
         await ctx.patch!({ emailSentAt: new Date() })
       }
     }
     ```
     If Step 1 succeeds and Step 2 fails, clicking **Retry hook** skips Step 1 and completes Step 2.
   - **Rule 3 — Offload heavy work to a queue when available:** If the host has Cloudflare Queues / BullMQ / Inngest, the hook simply enqueues `{ entryId: entry.id, eventId: ctx.event.id }` and returns; `retry-hook` then only retries failed enqueues.

#### 1.3 Configurable batch limits (`maxBatchSize`)

- Add `maxBatchSize?: number` to `WaitlistOptions` (`packages/waitlist/src/model.ts`) and `EarlyAccessOptions` (`packages/early-access/src/model.ts`).
- Export `DEFAULT_MAX_BATCH_SIZE = 100` and `HARD_MAX_BATCH_SIZE = 500` from `@admin-kit/core`.
- Construction-time validation `resolveMaxBatchSize(value)`: throws if not an integer in `[1, 500]`.
- Replace module-level `const MAX_IDS = 500` in `packages/waitlist/src/plugin.ts:33` and `packages/early-access/src/plugin.ts:34` with per-instance `idsSchema = z.array(z.string().min(1)).min(1).max(maxBatchSize)` applied to all bulk decision endpoints, `run-action`, and `retry-hook`.
- Return `maxBatchSize` in `GET /waitlist/config` and `GET /early-access/config` (update `WaitlistConfig` and `EarlyAccessConfig` in `client.ts`).
- In `packages/admin/src/waitlist-section.tsx` and `early-access-section.tsx`: helper `chunk(ids, config.maxBatchSize ?? 100)` splits oversized bulk selections into sequential HTTP requests and aggregates `{ updated, skipped, notFound, hookFailures }` / `{ results }` into a single summary toast, stopping early only on a transport/auth error.

#### 1.4 Rate-limit IP header enforcement, `access` parity, and edge-safe `policies.ts`

1. **Better Auth startup warning:** Add a small core helper `warnUnsafeRateLimitConfig(authContext, logger)` called once in `waitlist`, `earlyAccess`, and `features` `init(authContext)`. When `rateLimit?.enabled !== false` and (`rateLimit?.enabled === true` or `process.env.NODE_ENV === 'production'`) and neither `options.advanced?.ipAddress?.ipAddressHeaders?.length` nor `options.advanced?.ipAddress?.trustedProxies?.length` is set, log a single `warn`:
   > `admin-kit: Better Auth rateLimit is using the default x-forwarded-for header, which is spoofable behind reverse proxies. Set advanced.ipAddress.ipAddressHeaders (e.g. ['cf-connecting-ip'] on Cloudflare) or advanced.ipAddress.trustedProxies. See the production checklist.`
   > Deduplicate per `authContext` via a `WeakSet` so installing 3 add-ons logs the warning once.
2. **CLI `doctor` checks (`packages/cli/src/doctor.ts`):**
   - Recognize `access:` alongside `isAdmin|adminRoles` at line `197`.
   - Add static checks on `authSource`:
     - Warn if `rateLimit` is absent or `ipAddressHeaders` / `trustedProxies` is not configured.
     - Fail if `disableOriginCheck: true` or `disableCSRFCheck: true` is present (matches production checklist #4).
3. **Early Access `rateLimit` parity (`packages/early-access/src/plugin.ts`, `model.ts`):**
   - Add `rateLimit?: false | { request?: Partial<RateLimitRule>; status?: Partial<RateLimitRule> }` with the [rate-limiting](../features/rate-limiting.md) defaults (`request: { window: 60, max: 10 }`, `status: { window: 60, max: 60 }`), closing audit S12.
4. **`access` policy parity & Cloudflare Workers `policies.ts`:**
   - Add `access?: AccessConfig` to `EarlyAccessOptions` (`packages/early-access/src/model.ts`) and `FeaturesOptions` (`packages/features/src/model.ts`), wired identically to `packages/waitlist/src/plugin.ts:63-68` (rejecting `access` + `isAdmin` together, calling `assertValidAccess`).
   - Replace `node:crypto` + `Buffer` in `packages/core/src/policies.ts:1, 332, 341-342` with `crypto.subtle.digest('SHA-256', encoder.encode(token))` and a pure-JS constant-time `timingSafeEqualBytes(a: Uint8Array, b: Uint8Array)` helper (matching `token.ts` Web Crypto portability). Note: `urlToken.check` becomes `async`, which `Policy['check']` already supports (`boolean | Promise<boolean>`).
   - Extend `IpAllowlistOptions` (`packages/core/src/policies.ts:168-180`) to a discriminated union:
     ```ts
     export type IpAllowlistOptions =
       | {
           trustedProxies: readonly string[]
           ipResolver: (request: Request | null) => string | null | undefined
         }
       | {
           /**
            * Single-value header overwritten unconditionally by the edge proxy
            * (e.g. `'cf-connecting-ip'` on Cloudflare Workers, `'x-real-ip'` on nginx).
            * Rejects `'x-forwarded-for'` at construction time.
            */
           edgeHeader: string
         }
     ```
     At construction time, `policies.ipAllowlist` explicitly rejects `edgeHeader.toLowerCase() === 'x-forwarded-for'` so no host can accidentally trust a spoofable header!

---

### Part 2: Provider-Based Hexagonal Architecture (Track 2)

#### 2.1 Architecture overview

```
                        Host Application
       ┌────────────────────────┴────────────────────────┐
       │                                                 │
Better Auth Host Adapter                     Hono + Drizzle/D1 Adapter
(@niway/admin-kit/adapters/better-auth)     (@niway/admin-kit/adapters/hono + drizzle)
       │                                                 │
       └───────────────┬─────────────────────────────────┘
                       ▼
        Core Route Runner & Policy Chain (@admin-kit/core)
   ┌──────────┬──────────┬──────────┬──────────┬──────────┬──────────┬──────────┐
   │ Identity │  Store   │Transport │  Schema  │  Email   │ Captcha  │RateLimit │
   │   Port   │   Port   │   Port   │   Port   │   Port   │   Port   │   Port   │
   └──────────┴──────────┴──────────┴──────────┴──────────┴──────────┴──────────┘
        ▲                                          ▲          ▲          ▲
        │                                          │          │          │
  • Better Auth                              • Resend    • Turnstile  • Better Auth
  • Cloudflare Access JWT                    • CF Email  • BA plugin  • CF RateLimit
  • composeIdentity(...)                     • SMTP      • noop/test  • Memory/KV
                       │
                       ▼
        Framework-Neutral Add-on Definitions (zero better-auth imports)
        • waitlistDefinition()     • earlyAccessDefinition()     • featuresDefinition()
```

#### 2.2 The seven core ports (`packages/core/src/ports.ts`)

1. **`IdentityPort<Ctx>`**

   ```ts
   export type IdentityUserRef = {
     id: string
     email: string
     name: string | null
   }

   export interface IdentityPort<Ctx> {
     readonly id: string
     /** Resolves the authenticated caller for this request, or null. */
     getUser(ctx: Ctx, options?: { authoritative?: boolean }): Promise<HostUser | null>
     /**
      * Optional user directory lookups used by Early Access (grant/list) and
      * Features (grant/grantsOf). Better Auth adapter implements these over its
      * `user` table; hosts without a local user table can query their IdP or omit.
      */
     findUserById?(ctx: Ctx, id: string): Promise<IdentityUserRef | null>
     findUserByEmail?(ctx: Ctx, email: string): Promise<IdentityUserRef | null>
     findUsersByIds?(ctx: Ctx, ids: string[]): Promise<IdentityUserRef[]>
   }
   ```

   - `composeIdentity<Ctx>(providers: readonly IdentityPort<Ctx>[])`: tries each provider in order and returns the first non-null `HostUser`. Example for a host behind Cloudflare Access: `[cloudflareAccessIdentity, betterAuthIdentity]` — operators behind Cloudflare Access authenticate seamlessly via verified JWT without a second login, while normal app users continue using Better Auth sessions on `/early-access/request` and `/waitlist/status`.

2. **`StorePort<Ctx>`**

   ```ts
   export interface StorePort<Ctx> {
     readonly id: string
     store<Row>(ctx: Ctx, model: string): RecordStore<Row>
     transaction?<T>(ctx: Ctx, work: (txCtx: Ctx) => Promise<T>): Promise<T>
   }
   ```

   - Keeps existing `RecordStore<Row>` (`create`, `findOne`, `findMany`, `count`, `updateWhere`, `deleteWhere`) unchanged.
   - Keeps `HostAdapter<Ctx>` as a backwards-compatible composed interface (`IdentityPort<Ctx> & StorePort<Ctx> & { secret(ctx): string; request(ctx): Request | null; logger(ctx): Logger }`) so existing services and custom tests migrate smoothly.

3. **`SchemaPort` & `ModelDefinition`**

   ```ts
   export type KitSchemaField = {
     type: 'string' | 'number' | 'boolean' | 'date' | string[]
     required: boolean
     unique?: boolean
     index?: boolean
     input?: boolean
     defaultValue?: string | number | boolean | (() => Date)
     references?: {
       model: string
       field: string
       onDelete: 'no action' | 'restrict' | 'cascade' | 'set null' | 'set default'
     }
   }

   export type ModelIndex = { fields: [string, ...string[]]; unique?: boolean }

   export type ModelDefinition = {
     key: string
     defaultName: string
     fields: Record<string, KitSchemaField>
     indexes?: ModelIndex[]
   }

   export interface SchemaPort<HostSchema = unknown> {
     readonly id: string
     emit(models: readonly ModelDefinition[], overrides?: SchemaOverrides): HostSchema
   }
   ```

   - Add-ons declare `ModelDefinition[]` in pure TypeScript with zero host imports.
   - `betterAuthSchemaPort.emit(...)` produces the exact `BetterAuthDBSchema` + `mergeSchema` output today's `schema.test.ts` snapshots lock in.
   - `drizzleSchemaPort` provides `defineDrizzleTables(models, { dialect: 'sqlite' | 'pg', overrides })` and `generateSql(models, 'sqlite' | 'pg')` for non-Better-Auth hosts. Migrations remain owned by the host (drizzle-kit / wrangler d1 migrations / Prisma), per NIW2-655 Q1.

4. **`TransportPort<Ctx>` & `RouteDefinition`**

   ```ts
   export type RouteAuth = 'public' | 'optional-user' | 'user' | 'admin'

   export type RateLimitSpec = {
     key: string
     window: number
     max: number
   }

   export type RouteDefinition<Ctx, Input = unknown, Output = unknown> = {
     /** Stable operation id, e.g. `waitlistJoin` (also Better Auth endpoint key). */
     id: string
     method: 'GET' | 'POST'
     /** Logical path without basePath, e.g. `/waitlist/join`. */
     path: string
     auth: RouteAuth
     /** Standard Schema v1 (Zod 4 implements it natively). */
     input?: StandardSchemaV1<unknown, Input>
     inputSource?: 'body' | 'query'
     /** When true and a CaptchaPort is configured, core verifies captcha before handler. */
     captcha?: boolean
     rateLimit?: RateLimitSpec | null
     handler(args: {
       ctx: Ctx
       input: Input
       user: HostUser | null
       request: Request | null
     }): Promise<Output>
   }

   export interface TransportPort<Ctx, Mounted = unknown> {
     readonly id: string
     mount(addons: readonly AddonDefinition<Ctx>[], runtime: KitRuntime<Ctx>): Mounted
   }
   ```

   - Core helper `executeRoute(route, runtime, ctx, rawInput)` executes in strict order:
     1. Rate limit (when `runtime.rateLimit` is provided and `route.rateLimit` is non-null; Better Auth adapter instead passes rules to Better Auth's native `plugin.rateLimit`).
     2. Captcha verification (when `route.captcha === true` and `runtime.captcha` is configured).
     3. Auth resolution & policy chain:
        - `admin` → `requireAdmin(...)` (runs ADR 0601 policy chain in core, identical across every transport!).
        - `user` → `identity.getUser(ctx)`, throws `401 UNAUTHORIZED` if null.
        - `optional-user` → `identity.getUser(ctx)` (may be null).
        - `public` → skips session lookup.
     4. Standard Schema validation (`~standard.validate(rawInput)`) → throws `KitError('BAD_REQUEST', 'VALIDATION_ERROR', ...)` on issues.
     5. Route `handler(...)`.
   - `AddonDefinition<Ctx>`:
     ```ts
     export type AddonDefinition<Ctx> = {
       id: string
       models: ModelDefinition[]
       routes: RouteDefinition<Ctx, any, any>[]
       /** Optional host-triggered lifecycle hooks (e.g. waitlist.triggers.userSignedUp). */
       triggers?: Record<string, (...args: any[]) => Promise<void>>
       /** Optional programmatic server API (e.g. earlyAccess.has, features.isEnabled). */
       api?: Record<string, (...args: any[]) => any>
       /** Called once when all add-ons are wired together (replaces Better Auth plugin discovery). */
       wire?(siblings: ReadonlyMap<string, AddonDefinition<Ctx>>): void
     }
     ```
     Notice `wire(siblings)` cleanly replaces `features/src/plugin.ts:157-179`'s Better Auth `context.options.plugins.find(...)` lookup for early-access read-through!

5. **`EmailPort`**

   ```ts
   export type EmailMessage = {
     to: string | readonly string[]
     from?: string
     replyTo?: string
     subject: string
     html?: string
     text?: string
     headers?: Record<string, string>
     /** Mapped to provider idempotency header where supported (e.g. Resend `Idempotency-Key`). */
     idempotencyKey?: string
     tags?: Record<string, string>
   }

   export type EmailSendResult = { id: string }

   export interface EmailPort {
     readonly id: string
     send(message: EmailMessage): Promise<EmailSendResult>
   }
   ```

   - Wired on `KitRuntime` (or per-add-on options) and exposed as `ctx.email` on `HookContext`.
   - First-party adapters (in `packages/core/src/providers/email/` → subpath `@niway/admin-kit/providers/email`):
     - `resendEmail({ apiKey, defaultFrom, fetch? })`: pure `fetch` `POST https://api.resend.com/emails` with `Authorization: Bearer <apiKey>` and optional `Idempotency-Key` header. Zero Node dependencies; works on Cloudflare Workers, Bun, Node.
     - `cloudflareEmail({ binding, defaultFrom })`: wraps Cloudflare Workers Email Sending binding (`send(message)` constructing RFC 5322 / `EmailMessage` or delegating to binding's structured send API).
     - `smtpEmail({ transport, defaultFrom })`: accepts any `{ sendMail(opts): Promise<{ messageId: string }> }` (e.g. a host's Nodemailer transporter) so `@niway/admin-kit` never bundles or depends on `nodemailer`.
     - `memoryEmail()`: stores sent messages in an array for tests and local playground dev.

6. **`CaptchaPort`**

   ```ts
   export type CaptchaVerifyInput = {
     token: string
     remoteIp?: string | null
     action?: string
     request: Request
   }

   export type CaptchaVerifyResult = { ok: true } | { ok: false; code?: string }

   export interface CaptchaPort {
     readonly id: string
     /** Header to extract token from when not in body. Default: `'x-captcha-response'`. */
     readonly headerName?: string
     /** Body field to extract token from when not in header. Default: `'captchaToken'`. */
     readonly bodyField?: string
     verify(input: CaptchaVerifyInput): Promise<CaptchaVerifyResult>
   }
   ```

   - First-party adapters (in `packages/core/src/providers/captcha/` → subpath `@niway/admin-kit/providers/captcha`):
     - `turnstileCaptcha({ secretKey, expectedHostname?, expectedAction?, fetch? })`: pure `fetch` `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` (form-encoded `secret`, `response`, optional `remoteip` from the adapter's trusted `clientIp` resolver). Validates `data.success === true`, and when configured checks `data.hostname === expectedHostname` and `data.action === expectedAction`.
     - `betterAuthCaptchaPassthrough()`: no-op adapter for hosts already using Better Auth's `captcha()` plugin on `/waitlist/join` (prevents double-redeeming single-use Turnstile tokens).
     - `testCaptcha(verdict)`: deterministic test double.
   - Token extraction in `executeRoute`: checks `request.headers.get(captcha.headerName ?? 'x-captcha-response')` first, then `body[captcha.bodyField ?? 'captchaToken']` (stripping `captchaToken` before passing body to `additionalFields` strict validation so it never causes a `400` unrecognized key!). Missing token → `400 CAPTCHA_REQUIRED`; failed verify → `403 CAPTCHA_FAILED`.
   - `<WaitlistForm />` (`packages/ui/src/components/waitlist-form.tsx`): optional `captchaToken?: string` prop (sent via `x-captcha-response` header on `waitlist.join`) and optional `renderCaptcha?: (props: { onToken(token: string | null): void }) => ReactNode` slot, keeping `@niway/admin-kit` free of Turnstile/reCAPTCHA widget scripts.

7. **`RateLimitPort`**

   ```ts
   export type RateLimitHit = {
     allowed: boolean
     remaining: number
     resetAt: number
   }

   export interface RateLimitPort {
     readonly id: string
     check(input: { key: string; window: number; max: number }): Promise<RateLimitHit>
   }
   ```

   - On Better Auth, `toBetterAuthPlugin` translates `RouteDefinition.rateLimit` directly into Better Auth's `plugin.rateLimit` (unchanged behavior).
   - On non-Better-Auth transports (Hono), `createHonoAdapter` takes optional `rateLimit?: RateLimitPort` AND **requires** an explicit `clientIp: (request: Request) => string | null` whenever `rateLimit` is provided — throwing at construction if omitted! Ships safe helpers: `cloudflareClientIp` (reads `cf-connecting-ip`), `trustedHeaderClientIp(header)` (rejects `'x-forwarded-for'`), and `memoryRateLimit()` (dev/test only) + `cloudflareRateLimit(binding)` (wraps Cloudflare Workers Rate Limiting binding `{ limit({ key }): Promise<{ success: boolean }> }`).

#### 2.3 External Identity adapter: Cloudflare Access JWT

Subpath: `@niway/admin-kit/adapters/cloudflare-access` (implemented in `packages/core/src/adapters/cloudflare-access.ts`, zero external deps, pure Web Crypto):

```ts
export type CloudflareAccessIdentityOptions = {
  /** Team domain, e.g. `'https://example.cloudflareaccess.com'`. */
  teamDomain: string
  /** Application Audience (AUD) tag(s) from Cloudflare Zero Trust dashboard. */
  aud: string | readonly string[]
  /** JWKS cache TTL in ms. Default: 5 minutes; auto-refetches once on unknown `kid`. */
  jwksCacheTtlMs?: number
  /** Optional mapper to assign `role`, `adminSince`, or `name` from verified JWT claims. */
  mapUser?: (claims: CloudflareAccessClaims) => Partial<Pick<HostUser, 'name' | 'role' | 'adminSince'>>
  fetch?: typeof fetch
}
```

Verification flow:

1. Extract JWT from `Cf-Access-Jwt-Assertion` header, falling back to `CF_Authorization` cookie (never reads `Cf-Access-Authenticated-User-Email` directly, which is trivially spoofable if origin is reachable).
2. Decode header + payload; reject any `alg !== 'RS256'` or missing `kid`.
3. Fetch/cache JWKS from `${teamDomain}/cdn-cgi/access/certs` (refetching once on unknown `kid` to survive key rotation).
4. Verify RSASSA-PKCS1-v1_5 SHA-256 signature via `crypto.subtle.verify`.
5. Validate `iss === teamDomain`, `aud` intersects configured `aud` list, `exp` not expired (with small configurable clock skew, default 60s), `nbf`/`iat` sane, and non-empty `email` + `sub`.
6. Return `HostUser`: `{ id: claims.sub, email: claims.email, emailVerified: true, claims, ...mapUser?.(claims) }`.
7. Any verification failure returns `null` (and logs at `warn` level without logging the raw JWT) — failing closed to `401 UNAUTHORIZED`.

#### 2.4 Proof adapter: Bare Hono + Drizzle (SQLite/D1)

To prove the seven ports are genuinely host-agnostic, Track 2 ships a minimal, production-usable second host adapter:

- **Hono transport (`@niway/admin-kit/adapters/hono`):**
  - `createHonoAdapter(options)` accepts `{ store, identity, secret, addons, access?, email?, captcha?, rateLimit?, clientIp?, logger?, basePath? }`.
  - Returns a `Hono` sub-app (or `fetch(request: Request) => Promise<Response>` handler) mounting every `RouteDefinition` from every passed `AddonDefinition`, translating `KitError` into JSON `{ code, message, ...details }` with matching HTTP status (`400`/`401`/`403`/`404`/`409`/`429`).
  - Works with `createAdminKitClient({ basePath: '/api/admin-kit' })` and `<AdminPanel />` unchanged!
  - Works with zero `better-auth` installed!
- **Drizzle store (`@niway/admin-kit/adapters/drizzle`):**
  - `createDrizzleStore({ db, tables, dialect: 'sqlite' | 'pg' })` implements `StorePort` over any Drizzle instance (`drizzle-orm/d1`, `drizzle-orm/libsql`, `drizzle-orm/better-sqlite3`, `drizzle-orm/postgres-js`).
  - Translates `Filter[]` (`eq`, `ne`, `in`, `contains` using parameterized `LIKE` with escaped `%`/`_`, `lt`, `lte`, `gt`, `gte`), `sortBy`, `limit`, `offset`, `count`, `updateWhere` (returning exact affected row count for CAS transitions!), `deleteWhere`, and optional `transaction`.
  - Ships `waitlistSqliteTable()`, `earlyAccessSqliteTable()`, `featuresSqliteTables()` helpers (or generic `defineDrizzleSqliteTable(modelDef)`) so a Hono + D1 host wires its schema in ~5 lines.

#### 2.5 Lint guard & package hygiene (NIW2-655 D5)

- Add oxlint `no-restricted-imports` rule (in `.oxlintrc.json` overrides per package): forbid importing `better-auth` or `better-auth/*` anywhere in `packages/core/src`, `packages/waitlist/src`, `packages/early-access/src`, `packages/features/src` **except** `**/adapters/better-auth*.ts`, `**/*.test.ts`, and `**/test-harness.ts`.
- Update `packages/admin-kit/package.json`:
  - Add `peerDependenciesMeta` marking `better-auth`, `react`, `react-dom`, `hono`, `drizzle-orm` as `"optional": true`.
  - Add subpath exports (`src/<name>.ts`, `tsdown.config.ts`, `package.json` `exports`, `packages/admin-kit/README.md`, `exports.test.ts`):
    - `./adapters/better-auth`
    - `./adapters/hono`
    - `./adapters/drizzle`
    - `./adapters/cloudflare-access`
    - `./providers/email`
    - `./providers/captcha`
  - Keep existing exports (`.`, `./waitlist`, `./early-access`, `./features`, `./client`, `./react`, `./admin`, `./admin.css`) 100% backwards-compatible for Better Auth hosts!
  - Ensure `exports.test.ts` includes a test verifying `@niway/admin-kit`, `@niway/admin-kit/adapters/hono`, `@niway/admin-kit/adapters/cloudflare-access`, `@niway/admin-kit/providers/email`, and `@niway/admin-kit/providers/captcha` import cleanly when `better-auth` is NOT resolvable!

---

## Ordered implementation units (one PR per unit)

### Phase 1 — Worker-host-first gaps (ship first; unblocks the first consumer's operator panel immediately)

| Unit | Title                                                              | Depends on | Blocks the first consumer? |
| ---- | ------------------------------------------------------------------ | ---------- | ------------- |
| U1   | Server-only fields (`input: false`) + `HookContext.patch()`        | none       | **Yes**       |
| U2   | Hook outcome recording, surface, `retry-hook` endpoint & UI        | U1         | **Yes**       |
| U3   | Configurable `maxBatchSize` + panel auto-chunking                  | none       | **Yes**       |
| U4   | Rate-limit IP warnings, `doctor`, `access` parity, edge `policies` | none       | **Yes**       |

_(U1, U3, and U4 can be built in parallel; U2 builds on U1 so hook retry docs/tests can demonstrate `ctx.patch()` checkpointing.)_

---

#### Unit U1 — Server-only fields (`input: false`) + `HookContext.patch()`

- **Dependencies:** None.
- **Files to touch:**
  - `packages/core/src/fields.ts` (`FieldDef.input`, `DbField.input`, `toDbField`, `untrustedInputFields`, `untrustedFieldsShape`, `assertNoRequiredNonInputFields`, `FieldDescriptor.input`)
  - `packages/core/src/hooks.ts` (`HookContext.patch`)
  - `packages/waitlist/src/model.ts`, `packages/waitlist/src/plugin.ts`, `packages/waitlist/src/service.ts`
  - `packages/early-access/src/model.ts`, `packages/early-access/src/plugin.ts`, `packages/early-access/src/service.ts`
  - `apps/documentation/src/content/docs/waitlist.md`, `early-access.md`
- **Tests:**
  - `packages/core/src/core.test.ts`: `input: false` rejected in `untrustedFieldsShape`, excluded from `untrustedInputFields`, throws when combined with `required: true`, emits `input: false` in `toDbField`.
  - `packages/waitlist/src/waitlist.test.ts` & `packages/early-access/src/early-access.test.ts`:
    - Public `POST /waitlist/join` and `POST /early-access/request` sending an `input: false` field return `400`.
    - `GET /waitlist/fields` omits `input: false` fields; `GET /waitlist/config` and `GET /early-access/config` include them with `input: false`.
    - `onApprove` and custom `AdminAction` calling `ctx.patch({ inviteSentAt, lastError })` persist values visible in `GET /.../list`.
    - `ctx.patch({ status: 'completed' })` or unknown field throws and does not mutate base columns.
  - `packages/waitlist/src/schema.test.ts` & `packages/early-access/src/schema.test.ts`: verify generated schema includes `input: false` columns cleanly.
- **Acceptance criteria:**
  - [ ] `input: false` fields cannot be set from public `/waitlist/join` or `/early-access/request` (`400`), do not appear in `<WaitlistForm />`, and render as columns/drawer rows/CSV columns in `<AdminPanel />`.
  - [ ] `input: false` + `required: true` throws a clear construction-time error.
  - [ ] `ctx.patch()` updates only declared `additionalFields` through `StorePort` and refuses base/unknown fields.
  - [ ] `bun run verify` is green.

---

#### Unit U2 — Hook outcome recording, surface, manual `retry-hook`, and panel UX

- **Dependencies:** U1 (for `ctx.patch()` multi-step checkpointing tests and `HookContext` shape).
- **Files to touch:**
  - `packages/core/src/hooks.ts` (`HookOutcome`, `HookEvent`, `fireHook` return value & error sanitization)
  - `packages/waitlist/src/model.ts`, `service.ts`, `plugin.ts`, `client.ts` (5 `lastHook*` columns, `hookFailures` in `DecisionResult`, `hookStatus` filter in `list`, `POST /waitlist/retry-hook`)
  - `packages/early-access/src/model.ts`, `service.ts`, `plugin.ts`, `client.ts` (same)
  - `packages/admin/src/waitlist-section.tsx`, `packages/admin/src/early-access-section.tsx` (failed-hook indicator, drawer details, Retry hook button, warning toast on `hookFailures`)
  - `packages/ui/src/i18n.ts` (en + es strings)
  - `apps/playground/src/db/schema.ts` + migration & `examples/tanstack-start/src/db/schema.ts` + migration (for the 5 new nullable/defaulted columns)
  - `apps/documentation/src/content/docs/waitlist.md`, `early-access.md` (idempotency guidance & retry semantics)
- **Tests:**
  - `packages/core/src/core.test.ts`: `fireHook` returns `{ ok: true }` / `{ ok: false, error }`, strips stack traces, truncates at 500 chars, never throws.
  - `packages/waitlist/src/waitlist.test.ts` & `packages/early-access/src/early-access.test.ts`:
    - Failing `onApprove` still transitions entry to `approved`, persists `lastHookName: 'onApprove'`, `lastHookStatus: 'failed'`, `lastHookError`, `lastHookAttempts: 1`, and returns `hookFailures` in `decide()` / `hookError` on single approve.
    - `GET /.../list?hookStatus=failed` returns only failed entries.
    - `POST /.../retry-hook` re-invokes `onApprove` with the **same** `ctx.event.id` and `attempt: 2, isRetry: true`, does NOT re-transition status, clears `lastHookError`, sets `lastHookStatus: 'ok'`.
    - `POST /.../retry-hook` refuses an entry whose `lastHookStatus !== 'failed'` (`ok: false`).
    - Multi-step `onApprove` test using `ctx.patch()` proves Step 1 is skipped on retry and Step 2 succeeds.
    - `onJoin` retry re-mints a valid `statusToken`; `onComplete` retry resolves the linked `user`.
  - `packages/admin/src/panel.test.tsx`, `early-access-section.test.tsx`: warning toast on `hookFailures`, failed-hook badge and Retry button in drawer.
  - `schema.test.ts` snapshots updated for both add-ons.
- **Acceptance criteria:**
  - [ ] No hook failure is silently dropped; entry records latest outcome and admin response surfaces `hookFailures`.
  - [ ] Operator can filter to failed hooks and retry single or bulk entries from the panel or API.
  - [ ] `ctx.event.id` is deterministic across initial run and retries.
  - [ ] `bun run verify` and `bun run example:install` + example smoke pass.

---

#### Unit U3 — Configurable `maxBatchSize` and panel auto-chunking

- **Dependencies:** None (if merged after U2, also applies `maxBatchSize` to `retry-hook`).
- **Files to touch:**
  - `packages/core/src/actions.ts` or `packages/core/src/batch.ts` (`DEFAULT_MAX_BATCH_SIZE = 100`, `HARD_MAX_BATCH_SIZE = 500`, `resolveMaxBatchSize`)
  - `packages/waitlist/src/model.ts`, `plugin.ts`, `client.ts`
  - `packages/early-access/src/model.ts`, `plugin.ts`, `client.ts`
  - `packages/admin/src/waitlist-section.tsx`, `early-access-section.tsx`, `helpers.ts` (`chunk` helper + aggregated toast)
- **Tests:**
  - Construction throws on `maxBatchSize: 0`, `-1`, `1.5`, `501`.
  - Configured `maxBatchSize: 10` rejects 11 IDs with `400` on `bulk-approve`, `bulk-reject`, `bulk-revoke`, `run-action` (and `retry-hook`), and accepts 10.
  - `GET /.../config` returns `maxBatchSize`.
  - Panel test: selecting 5 rows when `config.maxBatchSize === 2` fires 3 sequential requests (`2 + 2 + 1`) and shows one aggregated toast.
- **Acceptance criteria:**
  - [ ] Hosts can configure `maxBatchSize` between `1` and `500` (default `100`).
  - [ ] All bulk/action endpoints enforce the configured cap; panel auto-chunks cleanly.
  - [ ] `bun run verify` is green.

---

#### Unit U4 — Rate-limit IP hardening, `doctor` checks, `access` parity, and edge-safe `policies.ts`

- **Dependencies:** None.
- **Files to touch:**
  - `packages/core/src/better-auth.ts` (`warnUnsafeRateLimitConfig` with `WeakSet` dedup)
  - `packages/core/src/policies.ts` (replace `node:crypto` + `Buffer` with Web Crypto `crypto.subtle` + constant-time byte XOR; add `edgeHeader` union branch on `policies.ipAllowlist`, rejecting `x-forwarded-for`)
  - `packages/waitlist/src/plugin.ts` (call `warnUnsafeRateLimitConfig` in `init`)
  - `packages/early-access/src/model.ts`, `plugin.ts` (add `options.access` parity + `options.rateLimit` rules per the [rate-limiting doc](../features/rate-limiting.md))
  - `packages/features/src/model.ts`, `plugin.ts` (add `options.access` parity + `warnUnsafeRateLimitConfig` in `init`)
  - `packages/cli/src/doctor.ts` (recognize `access:`, warn on missing `rateLimit`/`ipAddressHeaders`/`trustedProxies`, fail on `disableOriginCheck`/`disableCSRFCheck`)
  - `apps/documentation/src/content/docs/production-checklist.md`, `access-policies.md` (Cloudflare Workers `cf-connecting-ip` + `edgeHeader` recipe)
- **Tests:**
  - `packages/core/src/policies.test.ts`: Web Crypto `urlToken` timing-safe tests; `ipAllowlist` with `edgeHeader: 'cf-connecting-ip'` grants/denies; `ipAllowlist` with `edgeHeader: 'x-forwarded-for'` throws at construction.
  - `packages/early-access/src/early-access.test.ts` & `packages/features/src/features.test.ts`: `options.access` policy chain tests (403 `POLICY_DENIED` with `{ policy }`), `access` + `isAdmin` throws; early-access `rateLimit` default/override/disable tests.
  - `packages/waitlist/src/waitlist.test.ts`: `init` logs one-time warning when `rateLimit.enabled: true` without `ipAddressHeaders`/`trustedProxies`, silent when `ipAddressHeaders: ['cf-connecting-ip']` is set.
  - `packages/cli/src/commands.test.ts`: `doctor` tests for `access:`, rate-limit IP warning, and `disableOriginCheck` failure.
- **Acceptance criteria:**
  - [ ] Zero `node:crypto` or `Buffer` references remain in `packages/core/src/policies.ts`.
  - [ ] All three add-ons (`waitlist`, `earlyAccess`, `features`) support `access` and declare `rateLimit` rules.
  - [ ] Better Auth hosts get both a runtime warning and a `doctor` warning if `x-forwarded-for` is left as the rate-limit IP source.
  - [ ] `bun run verify` is green.

---

### Phase 2 — Provider Ports Refactor & Proof Adapter (Track 2)

| Unit | Title                                                                                                              | Depends on      |
| ---- | ------------------------------------------------------------------------------------------------------------------ | --------------- |
| U5   | Core ports (`ports.ts`), `executeRoute`, Standard Schema, & `composeIdentity`                                      | U1–U4           |
| U6   | `EmailPort` + Resend, Cloudflare Email, SMTP, Memory adapters                                                      | U5              |
| U7   | `CaptchaPort` + Turnstile, Better Auth passthrough + `<WaitlistForm />` slot                                       | U5              |
| U8   | External Identity: Cloudflare Access JWT adapter (Web Crypto JWKS)                                                 | U5              |
| U9   | Waitlist add-on: `definition.ts` + `adapters/better-auth.ts`                                                       | U5, U6, U7      |
| U10  | Early Access & Features add-ons: `definition.ts` + `adapters/better-auth.ts`                                       | U5, U9          |
| U11  | Better Auth adapter isolation, oxlint `no-restricted-imports`, optional peers                                      | U9, U10         |
| U12  | Proof adapter: bare Hono (`TransportPort`) + Drizzle SQLite/D1 (`StorePort`/`SchemaPort`) + end-to-end Worker test | U6, U7, U8, U11 |

---

#### Unit U5 — Core ports, `executeRoute`, and `composeIdentity`

- **Dependencies:** U1–U4 (so all new fields, hook outcomes, batch limits, and policies exist once before extraction).
- **Files to touch:**
  - `packages/core/src/ports.ts` (all 7 port interfaces, `ModelDefinition`, `RouteDefinition`, `AddonDefinition`, `KitRuntime`, `StandardSchemaV1` minimal type — no runtime dependency)
  - `packages/core/src/router.ts` (`executeRoute` running rate limit → captcha → auth/policies → Standard Schema validation → handler)
  - `packages/core/src/identity.ts` (`composeIdentity`, `cloudflareClientIp`, `trustedHeaderClientIp`)
  - `packages/core/src/adapters/better-auth.ts` (moved/re-exported from `better-auth.ts`, implementing `IdentityPort` including `findUserById`/`findUserByEmail`/`findUsersByIds`, `StorePort`, `SchemaPort`, and `toBetterAuthPlugin(definition, options)`)
  - `packages/core/src/host.ts` (`HostAdapter` kept as backwards-compatible type alias)
- **Tests:**
  - `packages/core/src/ports.test.ts`: unit tests for `executeRoute` order of enforcement (429 before captcha, captcha before handler, 401 before 403, policy chain on `auth: 'admin'`, Standard Schema validation 400), `composeIdentity` precedence and fallthrough.
- **Acceptance criteria:**
  - [ ] Zero `better-auth` imports in `ports.ts`, `router.ts`, `identity.ts`.
  - [ ] `toBetterAuthPlugin` translates a `RouteDefinition[]` + `ModelDefinition[]` into a Better Auth plugin with identical endpoint keys, status codes, and `mergeSchema` output.
  - [ ] All existing tests pass unchanged.

---

#### Unit U6 — `EmailPort` and first-party providers

- **Dependencies:** U5.
- **Files to touch:**
  - `packages/core/src/providers/email/resend.ts`
  - `packages/core/src/providers/email/cloudflare.ts`
  - `packages/core/src/providers/email/smtp.ts`
  - `packages/core/src/providers/email/memory.ts`
  - `packages/core/src/providers/email/index.ts`
  - `packages/admin-kit/src/providers-email.ts`, `tsdown.config.ts`, `package.json`, `README.md`, `exports.test.ts` (subpath `./providers/email`)
- **Tests:**
  - `packages/core/src/providers/email/email.test.ts`: Resend sends correct JSON + `Authorization` + `Idempotency-Key` and throws clean error on non-2xx; Cloudflare Email delegates to mock binding; SMTP delegates to mock `sendMail` transport; Memory records messages.
- **Acceptance criteria:**
  - [ ] Zero new runtime npm dependencies added to `packages/admin-kit/package.json`.
  - [ ] All adapters work under pure Web Standard globals (`fetch`) with zero Node built-in imports.

---

#### Unit U7 — `CaptchaPort`, Turnstile adapter, and `<WaitlistForm />` integration

- **Dependencies:** U5.
- **Files to touch:**
  - `packages/core/src/providers/captcha/turnstile.ts`
  - `packages/core/src/providers/captcha/passthrough.ts`
  - `packages/core/src/providers/captcha/index.ts`
  - `packages/ui/src/components/waitlist-form.tsx` (optional `captchaToken` / `renderCaptcha` props, passes `x-captcha-response` header)
  - `packages/core/src/client.ts` (`HttpClient.post` optional `headers` arg)
  - `packages/waitlist/src/client.ts` (optional `headers` / `captchaToken` on `join`)
  - `packages/admin-kit/src/providers-captcha.ts`, `tsdown.config.ts`, `package.json`, `README.md`, `exports.test.ts` (subpath `./providers/captcha`)
- **Tests:**
  - `packages/core/src/providers/captcha/captcha.test.ts`: Turnstile siteverify success, failure error codes, hostname mismatch, action mismatch, network error fail-closed.
  - `packages/core/src/ports.test.ts`: `executeRoute` strips `captchaToken` from body before strict schema validation, returns `400 CAPTCHA_REQUIRED` / `403 CAPTCHA_FAILED`.
  - `packages/ui/src/components/components.test.tsx`: `<WaitlistForm renderCaptcha={...} />` attaches `x-captcha-response` header on submit.
- **Acceptance criteria:**
  - [ ] Turnstile works with zero external SDK and zero Node built-ins.
  - [ ] Better Auth hosts using Better Auth's `captcha()` plugin do not double-verify tokens.

---

#### Unit U8 — External Identity: Cloudflare Access JWT adapter

- **Dependencies:** U5.
- **Files to touch:**
  - `packages/core/src/adapters/cloudflare-access.ts`
  - `packages/admin-kit/src/adapters-cloudflare-access.ts`, `tsdown.config.ts`, `package.json`, `README.md`, `exports.test.ts` (subpath `./adapters/cloudflare-access`)
- **Tests:**
  - `packages/core/src/adapters/cloudflare-access.test.ts`: real RS256 keypair generated with `crypto.subtle.generateKey`:
    - Valid JWT in `Cf-Access-Jwt-Assertion` header → returns `HostUser` (`emailVerified: true`, `claims`, `mapUser` applied).
    - Valid JWT in `CF_Authorization` cookie → succeeds.
    - Wrong `aud`, wrong `iss`, expired `exp`, tampered signature, `alg: none` / `HS256`, missing `email` → all return `null` (fail closed).
    - Key rotation: unknown `kid` triggers one JWKS refetch and succeeds with new key.
    - Spoofed `Cf-Access-Authenticated-User-Email` without valid JWT → returns `null`.
- **Acceptance criteria:**
  - [ ] Zero external dependencies; pure Web Crypto (`crypto.subtle`).
  - [ ] Composes cleanly with `betterAuthIdentity` via `composeIdentity` so operators behind Access need no second login.

---

#### Unit U9 — Extract Waitlist `definition.ts` + `adapters/better-auth.ts`

- **Dependencies:** U5, U6, U7.
- **Files to touch:**
  - `packages/waitlist/src/definition.ts` (host-neutral `waitlistDefinition(options)` returning `AddonDefinition` — zero `better-auth` imports)
  - `packages/waitlist/src/adapters/better-auth.ts` (`waitlist(options)` wrapping `waitlistDefinition` via `toBetterAuthPlugin` + `init` wiring `userSignedUp` database hooks + `warnUnsafeRateLimitConfig`)
  - `packages/waitlist/src/model.ts` (replace `BetterAuthCtx` with generic `Ctx`; `buildModels()` returns `ModelDefinition[]`)
  - `packages/waitlist/src/plugin.ts` (re-export from `./adapters/better-auth` for internal compatibility)
  - `packages/waitlist/src/index.ts` (export both `waitlist` and `waitlistDefinition`)
- **Tests:**
  - Every existing test in `packages/waitlist/src/waitlist.test.ts` and `schema.test.ts` (including Drizzle/Prisma snapshots) passes **without modification**.
- **Acceptance criteria:**
  - [ ] `packages/waitlist/src/definition.ts`, `model.ts`, `service.ts` contain zero `better-auth` imports.
  - [ ] Public `waitlist()` Better Auth plugin API and HTTP responses are byte-for-byte behaviour-preserving.

---

#### Unit U10 — Extract Early Access & Features `definition.ts` + `adapters/better-auth.ts`

- **Dependencies:** U5, U9.
- **Files to touch:**
  - `packages/early-access/src/definition.ts`, `adapters/better-auth.ts`, `model.ts`, `service.ts` (switch `host.store(ctx, 'user')` calls at `service.ts:204, 288` to `identity.findUsersByIds` / `identity.findUserById` / `identity.findUserByEmail` with graceful fallback when absent)
  - `packages/features/src/definition.ts`, `adapters/better-auth.ts`, `model.ts`, `service.ts` (switch `host.store(ctx, 'user')` at `service.ts:241, 444` to `identity.*`; move early-access read-through to `AddonDefinition.wire(siblings)` with Better Auth adapter passing installed sibling plugins)
- **Tests:**
  - All existing tests and schema snapshots in `packages/early-access` and `packages/features` pass **without modification**.
  - Add unit test proving `earlyAccess` and `features` read-through works via `wire(siblings)` with no Better Auth plugin context.
- **Acceptance criteria:**
  - [ ] Zero `better-auth` imports in `definition.ts`, `model.ts`, `service.ts` of both packages.
  - [ ] Existing `earlyAccess()` and `features()` Better Auth plugins are behaviour-preserving.

---

#### Unit U11 — Isolate Better Auth imports, enable oxlint guard, and make peers optional

- **Dependencies:** U9, U10.
- **Files to touch:**
  - `packages/core/src/index.ts` (remove eager `export * from './better-auth'`; move to `@admin-kit/core/adapters/better-auth`)
  - `packages/waitlist/src/client.ts`, `early-access/src/client.ts`, `features/src/client.ts` (keep `create*Api` free of `better-auth` imports; keep `*Client()` type-only `import type` or move Better Auth client plugins cleanly)
  - `.oxlintrc.json` (add `no-restricted-imports` error for `better-auth` / `better-auth/*` outside `packages/*/src/adapters/better-auth*.ts`, `*.test.ts`, `test-harness.ts`)
  - `packages/admin-kit/package.json` (`peerDependenciesMeta` marking `better-auth`, `react`, `react-dom` optional; add `./adapters/better-auth` export)
  - `packages/admin-kit/src/exports.test.ts` (add test importing core + providers with `better-auth` mocked as unresolvable)
  - `apps/playground`, `examples/tanstack-start` (update any direct `betterAuthHost` import if used)
- **Tests:**
  - `oxlint` fails if a test file adds a `better-auth` import into `packages/waitlist/src/service.ts` (verified manually during PR).
  - `exports.test.ts` verifies `@niway/admin-kit` imports cleanly in a Node subprocess with no `better-auth` installed.
- **Acceptance criteria:**
  - [ ] Oxlint enforces the hexagonal boundary on every PR.
  - [ ] `packages/admin-kit/package.json` marks `better-auth`, `react`, `react-dom` optional in `peerDependenciesMeta`.
  - [ ] `bun run verify` and `bun run example:install` pass.

---

#### Unit U12 — Second minimal adapter: Bare Hono + Drizzle (SQLite/D1) proof of ports

- **Dependencies:** U6, U7, U8, U11.
- **Files to touch:**
  - `packages/core/src/adapters/hono.ts` (`createHonoAdapter` implementing `TransportPort` + explicit `clientIp` requirement when `rateLimit` is enabled + `memoryRateLimit` & `cloudflareRateLimit`)
  - `packages/core/src/adapters/drizzle.ts` (`createDrizzleStore` implementing `StorePort` for SQLite/D1 & Postgres + `defineDrizzleSqliteTable` / `generateSql` implementing `SchemaPort`)
  - `packages/admin-kit/src/adapters-hono.ts`, `adapters-drizzle.ts`, `tsdown.config.ts`, `package.json` (optional peer deps `hono` and `drizzle-orm` in `peerDependencies` + `peerDependenciesMeta`), `README.md`, `exports.test.ts`
  - `apps/documentation/src/content/docs/providers.md` (new docs page: the 7 ports, Better Auth adapter, Hono + Drizzle/D1 + Cloudflare Access + Turnstile + Resend recipe)
- **Tests:**
  - `packages/core/src/adapters/hono-drizzle.test.ts`: full end-to-end integration test with **zero `better-auth` imports**:
    - In-memory SQLite via Drizzle (`createDrizzleStore`), Hono app (`createHonoAdapter`), `createCloudflareAccessIdentity` (real RS256 JWT), `memoryEmail()`, `testCaptcha()`, `memoryRateLimit()`, `cloudflareClientIp` (`cf-connecting-ip`), mounting `waitlistDefinition({ additionalFields: { inviteSentAt: { type: 'date', input: false } }, maxBatchSize: 10, hooks: { onApprove } })` + `earlyAccessDefinition(...)`.
    - Walks the entire lifecycle through `createAdminKitClient({ basePath: '/api/admin-kit', fetch: app.request })`:
      1. `POST /waitlist/join` without captcha → `400`; with valid captcha → `200 { ok: true }`.
      2. `POST /waitlist/join` attempting to set `inviteSentAt` (`input: false`) → `400`.
      3. Rate limit hits `429` keyed on `cf-connecting-ip`; rotating `x-forwarded-for` does NOT bypass it.
      4. `GET /waitlist/list` without CF Access JWT → `401`; with valid CF Access JWT → `200`.
      5. `POST /waitlist/approve` with failing `onApprove` → `200` with `hookError`, entry shows `lastHookStatus: 'failed'`; `POST /waitlist/retry-hook` succeeds, `ctx.patch({ inviteSentAt })` persists, `memoryEmail` received 1 email with deterministic `idempotencyKey`.
- **Acceptance criteria:**
  - [ ] Full waitlist + early-access + admin client loop passes on Hono + Drizzle SQLite + Cloudflare Access JWT + EmailPort + CaptchaPort + RateLimitPort with zero Better Auth code loaded.
  - [ ] `createHonoAdapter` throws at construction if `rateLimit` is passed without `clientIp`.
  - [ ] `bun run verify` and `bun run example:install` pass.

---

## Risks and mitigations

| Risk                                                                                                                                | Impact                                                         | Mitigation                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adding 5 `lastHook*` columns in U2 requires a DB migration for existing Better Auth hosts                                           | Existing schemas without the columns fail inserts/updates      | Package is still unpublished (`0.0.0`); update playground + example migrations in U2 and document columns clearly before v0.1.0 ships.                                                |
| Hook retry re-executing non-idempotent host side effects sends duplicate emails or upstream invites                                 | Duplicate user emails / upstream errors                        | Deterministic `ctx.event.id` passed on every invocation; `retry-hook` refuses entries where `lastHookStatus !== 'failed'`; checkpointing pattern (`ctx.patch`) documented and tested. |
| Removing `better-auth` from `@niway/admin-kit` root export breaks internal or early adopters                                        | Import error for `betterAuthHost` / `toApiError`               | Ship U11 before v0.1.0 (or in 0.x with clear migration note) and keep `@niway/admin-kit/waitlist` etc. unchanged as Better Auth plugins.                                              |
| `tsdown` declaration bundler memory regression when adding new adapter subpaths (AGENTS.md rule)                                    | OOM in CI build                                                | Keep every new source under `packages/core/src/` (already in `packages/admin-kit/tsconfig.json` `include`); `exports.test.ts:249` enforces single TS program automatically.           |
| Drizzle `updateWhere` row-count semantics differ across D1 (`meta.changes`), libSQL (`rowsAffected`), and Postgres (`.returning()`) | Broken compare-and-set transition uniqueness under concurrency | Unit-test `createDrizzleStore.updateWhere` CAS semantics explicitly (concurrent double-approve yields exactly 1 transition) and abstract dialect count extraction cleanly.            |
| Cloudflare Access JWKS fetch latency or key rotation on cold Workers                                                                | Temporary `401` on admin panel after key rotation              | In-memory isolate cache with 5-minute TTL plus automatic single refetch on unknown `kid`.                                                                                             |
| Adding `hono` / `drizzle-orm` to `peerDependencies` affects `lowest-peers.yml`                                                      | `scripts/lowest-peers.ts` rewrites catalog entries             | Keep `hono` and `drizzle-orm` as optional `peerDependencies` with concrete ranges (or add to `lowest-peers.ts` skip/allow list in U12).                                               |

---

## Change log

| Date       | Change                                                                          | Approved by |
| ---------- | ------------------------------------------------------------------------------- | ----------- |
| 2026-12-20 | Proposed spec covering Worker spike gaps (Track 1) and 7-port refactor (Track 2) | pending     |
