/**
 * End-to-end smoke test over HTTP against a RUNNING server, the same requests
 * the browser makes:
 *
 *   bun run dev        # or: bun run build && bun run start
 *   bun run smoke      # in another terminal
 *
 * It signs up and signs in, grants the admin role with `make-admin`, opens
 * /admin, joins the waitlist and approves the entry, then walks an
 * early-access request through approve and revoke while watching the gated
 * route flip. Every run uses fresh e-mail addresses, so it can run twice.
 * Exits 1 on the first failed check.
 */
export {}

const BASE = (process.env.BETTER_AUTH_URL ?? 'http://localhost:3100').replace(/\/$/, '')
const PASSWORD = 'correct-horse-battery'
const run = Date.now()

let failed = false
function check(name: string, ok: boolean, detail = '') {
  console.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) {
    failed = true
    process.exit(1)
  }
}

/** A minimal cookie jar, enough for Better Auth's session cookie. */
class Client {
  private cookies = new Map<string, string>()

  async fetch(path: string, init: { method?: string; body?: unknown } = {}) {
    const response = await fetch(`${BASE}${path}`, {
      method: init.method ?? 'GET',
      redirect: 'manual',
      headers: {
        origin: BASE,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(this.cookies.size
          ? { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') }
          : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const index = pair!.indexOf('=')
      this.cookies.set(pair!.slice(0, index), pair!.slice(index + 1))
    }
    return response
  }

  async json<T = Record<string, unknown>>(
    path: string,
    init?: { method?: string; body?: unknown },
  ) {
    const response = await this.fetch(path, init)
    return { status: response.status, body: (await response.json().catch(() => ({}))) as T }
  }
}

async function makeAdmin(email: string) {
  const child = Bun.spawn(['bun', 'scripts/make-admin.ts', email], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return (await child.exited) === 0
}

const anonymous = new Client()
const boss = new Client()
const ada = new Client()
const bossEmail = `boss+${run}@example.com`
const adaEmail = `ada+${run}@example.com`
const visitorEmail = `visitor+${run}@example.com`

// Public pages
const health = await anonymous.json('/api/health')
check('GET /api/health is 200', health.status === 200, String(health.status))
const home = await anonymous.fetch('/')
const homeHtml = await home.text()
check(
  'GET / is 200 and renders the waitlist form',
  home.status === 200 && homeHtml.includes('waitlist-form'),
  String(home.status),
)

// Sign up, sign out, sign in
const signUp = await boss.json('/api/auth/sign-up/email', {
  method: 'POST',
  body: { name: 'Boss', email: bossEmail, password: PASSWORD },
})
check('sign up is 200', signUp.status === 200, JSON.stringify(signUp.body))
const bossSignIn = new Client()
const signIn = await bossSignIn.json('/api/auth/sign-in/email', {
  method: 'POST',
  body: { email: bossEmail, password: PASSWORD },
})
check('sign in is 200', signIn.status === 200, JSON.stringify(signIn.body))
const wrong = await new Client().json('/api/auth/sign-in/email', {
  method: 'POST',
  body: { email: bossEmail, password: 'not-the-password' },
})
check('sign in with a wrong password is 401', wrong.status === 401, String(wrong.status))
const session = await bossSignIn.json<{ user?: { email: string; role: string } }>(
  '/api/auth/get-session',
)
check(
  'the session carries the user',
  session.body.user?.email === bossEmail,
  JSON.stringify(session.body),
)

// Admin gate
const before = await bossSignIn.json('/api/auth/waitlist/list')
check('admin list is 403 for a signed-in non-admin', before.status === 403, String(before.status))
const anon = await anonymous.json('/api/auth/waitlist/list')
check('admin list is 401 without a session', anon.status === 401, String(anon.status))
check('make-admin grants the role', await makeAdmin(bossEmail))
const adminPage = await bossSignIn.fetch('/admin')
check('GET /admin is 200', adminPage.status === 200, String(adminPage.status))
const config = await bossSignIn.json('/api/auth/waitlist/config')
check('admin config is 200 after make-admin', config.status === 200, String(config.status))

// Waitlist: public join, admin list and approve
const join = await anonymous.json('/api/auth/waitlist/join', {
  method: 'POST',
  body: { email: visitorEmail, source: 'smoke' },
})
check(
  'public waitlist join is accepted',
  join.status === 200 && join.body.ok === true,
  JSON.stringify(join.body),
)
const list = await bossSignIn.json<{ entries: { id: string; email: string }[] }>(
  `/api/auth/waitlist/list?search=${encodeURIComponent(visitorEmail)}`,
)
const entry = list.body.entries?.find((item) => item.email === visitorEmail)
check('admin list shows the new entry', entry !== undefined, JSON.stringify(list.body))
const approve = await bossSignIn.json('/api/auth/waitlist/approve', {
  method: 'POST',
  body: { id: entry!.id },
})
check('admin approves the entry', approve.status === 200, JSON.stringify(approve.body))
const status = await anonymous.json(
  `/api/auth/waitlist/status?email=${encodeURIComponent(visitorEmail)}`,
)
check('public status does not answer for an email', status.status === 401, String(status.status))
const decidedList = await bossSignIn.json<{ entries: { email: string; status: string }[] }>(
  `/api/auth/waitlist/list?search=${encodeURIComponent(visitorEmail)}`,
)
check(
  'admin list shows the entry approved',
  decidedList.body.entries?.find((item) => item.email === visitorEmail)?.status === 'approved',
  JSON.stringify(decidedList.body),
)

// Early access: request, approve, revoke, and the gated route follows
const adaUp = await ada.json('/api/auth/sign-up/email', {
  method: 'POST',
  body: { name: 'Ada', email: adaEmail, password: PASSWORD },
})
check('second user signs up', adaUp.status === 200, JSON.stringify(adaUp.body))
check('GET /api/beta is 401 signed out', (await anonymous.json('/api/beta')).status === 401)
check('GET /api/beta is 403 without access', (await ada.json('/api/beta')).status === 403)
const ask = await ada.json('/api/auth/early-access/request', {
  method: 'POST',
  body: { feature: 'cloud-beta' },
})
check('early access request is pending', ask.body.status === 'pending', JSON.stringify(ask.body))
check('GET /api/beta is still 403 while pending', (await ada.json('/api/beta')).status === 403)
const requests = await bossSignIn.json<{ entries: { id: string; user: { email: string } }[] }>(
  '/api/auth/early-access/list?feature=cloud-beta',
)
const request = requests.body.entries?.find((item) => item.user.email === adaEmail)
check('admin list shows the request', request !== undefined, JSON.stringify(requests.body))
const decided = await bossSignIn.json('/api/auth/early-access/approve', {
  method: 'POST',
  body: { id: request!.id },
})
check('admin approves the request', decided.status === 200, JSON.stringify(decided.body))
const granted = await ada.json('/api/beta')
check('GET /api/beta is 200 once approved', granted.status === 200, String(granted.status))
const own = await ada.json('/api/auth/early-access/status?feature=cloud-beta')
check('early-access status is approved', own.body.status === 'approved', JSON.stringify(own.body))
const revoked = await bossSignIn.json('/api/auth/early-access/revoke', {
  method: 'POST',
  body: { id: request!.id },
})
check('admin revokes the request', revoked.status === 200, JSON.stringify(revoked.body))
check('GET /api/beta is 403 again after the revoke', (await ada.json('/api/beta')).status === 403)

// Sign out
const out = await bossSignIn.json('/api/auth/sign-out', { method: 'POST', body: {} })
check('sign out is 200', out.status === 200, String(out.status))
check(
  'the session is gone after sign out',
  (await bossSignIn.json('/api/auth/waitlist/list')).status === 401,
)

console.info(failed ? 'smoke failed' : 'smoke passed')
