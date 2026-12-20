# NIW2-654: AK-17 Features add-on (typed flags in code, state in the host's API, Labs opt-in)

> **Proposed spec, not approved.** Design only. Nothing in this document is implemented.
> Path: `docs/specs/NIW2-654-ak-17-features-add-on.md` · Linear: https://linear.app/niway/issue/NIW2-654 ·
> Epic: NIW2-245 (Admin Kit v0.1) · ADRs: `docs/adr/0701`, `0702` (Proposed; NIW2-654 owns the 0701+ range)

## One-minute block

**Summary.** A `features` add-on that gives a host its own feature-flag service without a vendor:
the host declares the **registry in code** (typed keys, offline default, whether a key is a Labs
experiment a user may opt into), and the backend stores **only state per known key**: a mode
(`on` / `off` / `targeted`), per-user grants and per-user opt-ins. Clients read one endpoint with their
session and receive a map of key to boolean; they drop any key they do not know. The server never
sends code, expressions or anything but booleans for keys the client already compiled against, so a
flag can only switch between paths that already shipped. A client can request or opt in only where the
server allows it; it can never grant itself a flag. The admin panel gets a Features section: mode per
flag, grants per user, opt-in counts. Early access (NIW2-248) stays the request-and-approve flow; an
approved early-access entry for a feature key counts as a grant.

| #   | Decision                                                                                                                                                                                                                                                  | Why                                                                                                            | ADR                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| D1  | The registry lives in the host's code: `features({ registry: { key: { default, labs?, title?, description? } } })`. The backend stores state only for registry keys; an unknown key is a type error and a 400.                                            | The code that reads a flag is the only place that knows what the flag means; the server must not invent keys.  | [0701](../adr/0701-flags-declared-in-code-state-per-known-key.md) |
| D2  | State model: `ak_feature_state { key, mode: on \| off \| targeted, optInAllowed, updatedBy, updatedAt }` and `ak_feature_grant { subjectId, key, source: granted \| opt-in, decidedBy, createdAt }`, unique `(subjectId, key)`.                           | Three facts a panel needs: everyone, nobody, some; who was granted; who opted in.                              | in 0701                                                           |
| D3  | Effective value, in order: `mode on` → true; `mode off` → false; a `granted` row → true; `labs && optInAllowed && opt-in row` → true; else the registry default.                                                                                          | A kill switch must beat a grant; a grant must beat an opt-in; the default is what offline clients already use. | [0702](../adr/0702-effective-flag-value-order.md)                 |
| D4  | Endpoints. User: `GET /features/me` (map for every registry key), `GET /features/labs` (labs keys with availability and my opt-in), `POST /features/opt-in { key, enabled }`. Admin: `config`, `list`, `stats`, `set-state`, `grant`, `revoke`, `grants`. | One read for clients; the Labs catalog is a separate, smaller read; admin operations mirror early access.      | in 0701                                                           |
| D5  | When the early-access add-on is installed and declares the same key, an `approved` entry counts as a `granted` row (read-through, no copy).                                                                                                               | Request-and-approve already exists; duplicating it would create two sources of truth for the same grant.       | in 0702                                                           |
| D6  | Non-browser clients (desktop apps) use the same endpoints with a bearer session; the JSON contract is documented and versioned; clients cache the last map and fall back to the registry default offline.                                                 | Kaipu's desktop app is the first consumer and is offline-first.                                                | in 0701                                                           |
| D7  | Rate limits on the user endpoints per [rate limiting](../features/rate-limiting.md); every admin mutation is audited per NIW2-308 D5 once it lands.                                                                                                                                            | Public-ish endpoints with a session are still endpoints.                                                       | none                                                              |

**Open questions** (recommended answers below; none decided here):

1. Percentage rollouts in 0.x? _Recommend: no; `targeted` plus grants covers the owner's case; a stable hash bucket is a later `mode`._
2. Does `GET /features/me` work without a session? _Recommend: yes, returning only `mode on/off` and defaults (no grants, no opt-ins), so signed-out clients still honour kill switches._
3. Should the registry carry `labs` metadata (title, description) or should clients own the copy? _Recommend: clients own the copy (they localize it); the registry carries only `labs: true`._

**Out of scope.** A/B experiments and metrics; percentage rollouts; a flag SDK with streaming updates
(polling is enough; clients re-read on launch and on sign-in); an MCP server (later, over these
endpoints); migrating a host's existing PostHog flags (Kaipu decides that in NIW2-603's amendment).

## Failures this must protect against

- The server returns a key the client does not know, and the client crashes or evaluates it.
- A client sets a flag for itself through an endpoint meant for admins, or opts into a key that is
  not `labs`, or opts in while `optInAllowed` is false.
- A kill switch (`mode off`) is overridden by a grant.
- Two sources of truth for one grant (early access and features) disagree.
- Offline, a client treats "unknown" as `true`.
- An admin sets state for a key the registry does not have (typo), silently creating a dead flag.

## Acceptance criteria

- [ ] Registry keys are typed at the host; an unknown key fails type-checking and answers 400.
- [ ] Effective value tested for every combination of mode, grant, opt-in and default (table test).
- [ ] `POST /features/opt-in` answers 403 for a non-labs key and for `optInAllowed: false`.
- [ ] `GET /features/me` answers for signed-out callers with modes and defaults only (if Q2 holds).
- [ ] Early-access `approved` is read as a grant when both add-ons are installed, with a test.
- [ ] Panel section renders modes, grants and opt-in counts from what the backend declares.
- [ ] The client contract is documented for bearer-session clients with an example response.

---

## Problem

Hosts put behaviour behind flags evaluated by a vendor (PostHog, LaunchDarkly) or by hand. The vendor
knows devices, not the host's users; the host's admin panel cannot flip a flag; and a user cannot opt
into an experiment. The owner wants flags the Console controls, evaluated for the signed-in user,
with no way for a client to escalate, and without the host operating a second identity.

## Design

### Registry (host code)

```ts
import { features } from '@niway/admin-kit/features'

export const featuresPlugin = features({
  registry: {
    'native-cursor-capture': { default: false, labs: true },
    'bypass-login': { default: true },
  },
})
type Key = FeatureKeyOf<typeof featuresPlugin> // 'native-cursor-capture' | 'bypass-login'
```

`features` validates key names (`^[a-z][a-z0-9-]*$`, ≤ 100) and uniqueness at construction, like
`earlyAccess` does.

### Evaluation (server)

`featuresPlugin.evaluate(subjectId | null)` returns `Record<Key, boolean>` following D3. `isEnabled(subjectId, key)`
is the single-key form. Both read `ak_feature_state` once and the subject's grants once.

### Client contract

```http
GET /api/auth/features/me
Authorization: Bearer <session token>   (or the session cookie)

200 { "flags": { "native-cursor-capture": true, "bypass-login": true }, "version": 1 }
```

Clients keep a typed registry of their own and **drop keys they do not know**; a missing key uses the
client's default. Kaipu's desktop app already has this shape (`FLAG_NAMES`, `FLAG_DEFAULTS`,
`parseFlagOverrides`).

### Panel

A Features section: one row per registry key with mode select, `optInAllowed` switch, grant count,
opt-in count; a drawer to grant or revoke per user by email. Rendered from `GET /features/config`
like the other sections.

### Relation to early access

Early access answers "who asked and who was approved". Features answers "is it on for this user".
D5 bridges them read-only so the owner can keep approving in one place.

## Open questions

See the one-minute block.

## Dependencies

- Builds on NIW2-248 (early access) for D5 and on the core; adopts `adminKit()` (NIW2-308) when it
  lands. Kaipu consumes it in NIW2-657.
