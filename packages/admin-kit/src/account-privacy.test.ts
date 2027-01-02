// Export and deletion through a real Better Auth instance with every add-on installed.
import { banners } from '@admin-kit/banners'
import { earlyAccess } from '@admin-kit/early-access'
import { features } from '@admin-kit/features'
import { feedback } from '@admin-kit/feedback'
import { waitlist } from '@admin-kit/waitlist'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  betterAuthUserDirectory,
  people,
  recentSignIn,
  type PeopleOptions,
} from '@admin-kit/people'
import { createHarness } from '../../people/src/test-harness'

const directory = () => betterAuthUserDirectory({ allowDelete: true, exportFields: ['name'] })
const privacy = (): PeopleOptions => ({
  tags: true,
  notes: true,
  directory: directory(),
  accountExport: true,
  accountDeletion: { confirm: recentSignIn() },
})

const everyAddOn = () => [
  waitlist({ referrals: true }),
  earlyAccess({ features: ['beta'] }),
  features({ registry: { beta: { default: false } } }),
  feedback(),
  banners(),
]

type AuthOptions = Omit<Parameters<typeof createHarness>[1] & {}, 'extraPlugins'>

async function setup(
  options: PeopleOptions = privacy(),
  authOptions: AuthOptions = {},
  addOns = everyAddOn(),
) {
  const harness = await createHarness(people(options), { ...authOptions, extraPlugins: addOns })
  const { auth, ORIGIN, PASSWORD } = harness
  const context = await auth.$context
  const adapter = context.adapter

  const admin = await harness.sessionFor('admin@example.com', 'admin')
  const targetSession = await harness.sessionFor('target@example.com')
  await harness.sessionFor('other@example.com')
  // Proven owners: without it a waitlist entry is only ever left for review.
  harness.sqlite.exec("UPDATE user SET emailVerified = 1 WHERE email != 'admin@example.com'")

  const idOf = async (email: string) => {
    const row = await adapter.findOne<{ id: string }>({
      model: 'user',
      where: [{ field: 'email', value: email }],
    })
    return row!.id
  }
  const ids = {
    admin: await idOf('admin@example.com'),
    target: await idOf('target@example.com'),
    other: await idOf('other@example.com'),
  }

  const call = async (
    path: string,
    session: Headers | null = admin,
    body?: unknown,
  ): Promise<{ status: number; body: any; headers: Headers }> => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: ORIGIN,
          ...(session ? { cookie: session.get('cookie')! } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
    const text = await response.text()
    return {
      status: response.status,
      body: text ? JSON.parse(text) : null,
      headers: response.headers,
    }
  }

  const create = (model: string, data: Record<string, unknown>) =>
    adapter.create<Record<string, unknown>, { id: string }>({ model, data })
  const count = (model: string, field: string, value: string) =>
    adapter.count({ model, where: [{ field, value }] })

  /** One row of every kind for one account. */
  async function seed(userId: string, email: string, note: string) {
    const now = new Date()
    const tag = await create('peopleTag', {
      name: `tag-${note}`,
      nameKey: `tag-${note}`,
      createdAt: now,
    })
    await create('peopleUserTag', {
      tagId: tag.id,
      userId,
      membershipKey: `${tag.id}:${userId}`,
      createdAt: now,
    })
    await create('peopleNote', {
      userId,
      authorId: ids.admin,
      body: `internal ${note}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    const entry = await create('waitlistEntry', {
      email,
      source: `source-${note}`,
      status: 'completed',
      position: note === 'target' ? 1 : 2,
      userId,
      createdAt: now,
      referralCode: `code-${note}`,
      referralCount: 0,
    })
    await create('earlyAccess', {
      userId,
      feature: 'beta',
      status: 'pending',
      note: `request ${note}`,
      requestKey: `${userId}:beta`,
      createdAt: now,
    })
    await create('featureGrant', {
      userId,
      key: 'beta',
      source: 'granted',
      decidedBy: ids.admin,
      createdAt: now,
    })
    const item = await create('feedbackItem', {
      userId,
      title: `idea ${note}`,
      body: `body ${note}`,
      status: 'open',
      published: true,
      createdAt: now,
      updatedAt: now,
    })
    const banner = await create('banner', {
      state: 'draft',
      draft: '{}',
      revision: 1,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: ids.admin,
    })
    await create('bannerDismissal', {
      dismissalKey: `banner:1:${userId}`,
      bannerId: banner.id,
      userId,
      createdAt: now,
    })
    return { entry: entry.id, item: item.id }
  }

  const vote = (itemId: string, userId: string) =>
    create('feedbackVote', {
      itemId,
      userId,
      voteKey: `${itemId}:${userId}`,
      createdAt: new Date(),
    })

  const rowsOf = async (userId: string) =>
    Object.fromEntries(
      await Promise.all(
        [
          'peopleUserTag',
          'peopleNote',
          'waitlistEntry',
          'earlyAccess',
          'featureGrant',
          'feedbackItem',
          'feedbackVote',
          'bannerDismissal',
        ].map(async (model) => [model, await count(model, 'userId', userId)] as const),
      ),
    )

  const remove = (userId = ids.target, email = 'target@example.com', session = admin) =>
    call('/people/delete', session, { userId, email })

  return {
    ...harness,
    context,
    adapter,
    admin,
    targetSession,
    ids,
    idOf,
    call,
    create,
    count,
    seed,
    vote,
    rowsOf,
    remove,
    signIn: (email: string) =>
      call('/sign-in/email', null, { email, password: PASSWORD }).then((r) => r.status),
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('account export', () => {
  it('carries the account’s own records and nothing else', async () => {
    const t = await setup()
    const mine = await t.seed(t.ids.target, 'target@example.com', 'target')
    const theirs = await t.seed(t.ids.other, 'other@example.com', 'other')
    await t.vote(theirs.item, t.ids.target)
    await t.vote(mine.item, t.ids.other)

    const prepared = await t.call('/people/export', t.admin, { userId: t.ids.target })
    expect(prepared.status).toBe(200)
    expect(prepared.headers.get('cache-control')).toContain('no-store')
    expect(prepared.body.complete).toBe(true)
    expect(prepared.body.modules.map((m: any) => `${m.id}:${m.status}`)).toEqual([
      'account:included',
      'people:included',
      'waitlist:included',
      'early-access:included',
      'features:included',
      'feedback:included',
      'banners:included',
    ])

    const download = await t.call('/people/export/download', t.admin, {
      token: prepared.body.token,
    })
    expect(download.status).toBe(200)
    expect(download.headers.get('cache-control')).toContain('no-store')
    const text = JSON.stringify(download.body)
    expect(download.body.format).toBe('admin-kit.account-export')
    expect(download.body.version).toBe(1)
    for (const expected of ['target@example.com', 'tag-target', 'source-target', 'idea target']) {
      expect(text).toContain(expected)
    }
    // Internal notes, other people, staff ids, password hashes and session tokens.
    const hash = t.sqlite.prepare('SELECT password FROM account WHERE userId = ?')
    const secrets = [
      (hash.get(t.ids.target) as { password: string }).password,
      (t.sqlite.prepare('SELECT token FROM session WHERE userId = ?').get(t.ids.target) as any)
        .token,
    ]
    for (const absent of [
      'internal target',
      'request target',
      'other@example.com',
      'idea other',
      'body other',
      t.ids.admin,
      ...secrets,
    ]) {
      expect(text).not.toContain(absent)
    }
    const account = download.body.modules[0].records
    expect(account.host.signInMethods).toEqual([
      expect.objectContaining({ providerId: 'credential' }),
    ])
    expect(account.host.fields).toEqual({ name: 'Person' })
  })

  it('says it is incomplete when the caller may not read an add-on', async () => {
    const harness = await createHarness(people({ ...privacy(), permissions: { admin: ['*'] } }), {
      extraPlugins: [feedback({ permissions: { admin: ['feedback.publish'] } })],
    })
    const admin = await harness.sessionFor('admin@example.com', 'admin')
    await harness.sessionFor('target@example.com')
    const { id } = harness.sqlite
      .prepare('SELECT id FROM user WHERE email = ?')
      .get('target@example.com') as { id: string }
    const response = await harness.post(
      '/people/export',
      { userId: id },
      { cookie: admin.get('cookie')!, origin: harness.ORIGIN },
    )
    const body = (await response.json()) as any
    expect(body.complete).toBe(false)
    expect(body.modules).toContainEqual({ id: 'feedback', status: 'not-permitted' })
  })

  it('refuses a download that expired, or that another admin asked for', async () => {
    const t = await setup()
    const second = await t.sessionFor('second@example.com', 'admin')
    const prepared = await t.call('/people/export', t.admin, { userId: t.ids.target })
    const { token } = prepared.body

    const stolen = await t.call('/people/export/download', second, { token })
    expect(stolen).toMatchObject({ status: 403, body: { code: 'DOWNLOAD_EXPIRED' } })

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 301_000)
    const late = await t.call('/people/export/download', t.admin, { token })
    expect(late).toMatchObject({ status: 403, body: { code: 'DOWNLOAD_EXPIRED' } })
  })
})

describe('account deletion', () => {
  it('removes one account everywhere, once, and leaves the others alone', async () => {
    const options = privacy()
    const deleteUser = vi.spyOn(options.directory!, 'deleteUser' as never)
    const t = await setup(options)
    const theirs = await t.seed(t.ids.other, 'other@example.com', 'other')
    const mine = await t.seed(t.ids.target, 'target@example.com', 'target')
    await t.vote(theirs.item, t.ids.target)
    await t.vote(mine.item, t.ids.other)
    await t.adapter.update({
      model: 'waitlistEntry',
      where: [{ field: 'id', value: theirs.entry }],
      update: { referrerId: mine.entry },
    })
    expect(await t.call('/get-session', t.targetSession)).toMatchObject({
      body: { user: { id: t.ids.target } },
    })
    const before = await t.rowsOf(t.ids.other)

    const done = await t.remove()
    expect(done).toMatchObject({ status: 200, body: { status: 'completed', stage: null } })
    expect(done.headers.get('cache-control')).toContain('no-store')

    expect(Object.values(await t.rowsOf(t.ids.target))).toEqual(Array(8).fill(0))
    expect(await t.count('user', 'id', t.ids.target)).toBe(0)
    expect(await t.count('session', 'userId', t.ids.target)).toBe(0)
    expect(await t.count('account', 'userId', t.ids.target)).toBe(0)
    // Their vote on the deleted item goes with it; everything else of theirs stays.
    expect(await t.rowsOf(t.ids.other)).toEqual({ ...before, feedbackVote: 0 })
    const kept = await t.adapter.findOne<any>({
      model: 'waitlistEntry',
      where: [{ field: 'id', value: theirs.entry }],
    })
    expect(kept.referrerId).toBeNull()

    // The old session and the old password no longer work.
    expect((await t.call('/get-session', t.targetSession)).body).toBeNull()
    expect(await t.signIn('target@example.com')).toBe(401)

    const again = await t.remove()
    expect(again).toMatchObject({ status: 200, body: { status: 'completed' } })
    expect(deleteUser).toHaveBeenCalledTimes(1)
    expect(await t.count('peopleDeletion', 'userId', t.ids.target)).toBe(1)
    const record = t.sqlite.prepare('SELECT * FROM peopleDeletion').get()
    expect(JSON.stringify(record)).not.toContain('target@example.com')
  })

  it('removes the invitation the account signed up with, and the address can be invited again', async () => {
    const t = await setup()
    await t.call('/people/invitations/create', t.admin, { emails: ['new@example.com'] })
    await t.sessionFor('new@example.com')
    const userId = await t.idOf('new@example.com')
    expect(await t.count('peopleInvitation', 'email', 'new@example.com')).toBe(1)

    await t.remove(userId, 'new@example.com')
    expect(await t.count('peopleInvitation', 'email', 'new@example.com')).toBe(0)
    const again = await t.call('/people/invitations/create', t.admin, {
      emails: ['new@example.com'],
    })
    expect(again.body.created).toHaveLength(1)
  })

  it('keeps an invitation an earlier owner of the address accepted', async () => {
    const t = await setup()
    // Accepted moments ago, but by no account on record: closeness in time proves nothing.
    const now = new Date()
    const invitation = await t.create('peopleInvitation', {
      email: 'target@example.com',
      status: 'accepted',
      createdAt: now,
      acceptedAt: now,
    })
    const left = [{ module: 'people', id: invitation.id }]
    const plan = await t.call(`/people/account?userId=${t.ids.target}`)
    expect(plan.body.deletion.review).toEqual(left)
    const prepared = await t.call('/people/export', t.admin, { userId: t.ids.target })
    expect(prepared.body).toMatchObject({ complete: false, review: left })
    expect((await t.remove()).body).toMatchObject({ status: 'completed', review: left })
    expect(await t.count('peopleInvitation', 'email', 'target@example.com')).toBe(1)
  })

  it('finds the invitation the account accepted after its address changed', async () => {
    const t = await setup()
    await t.call('/people/invitations/create', t.admin, { emails: ['new@example.com'] })
    await t.sessionFor('new@example.com')
    const userId = await t.idOf('new@example.com')
    await t.adapter.update({
      model: 'user',
      where: [{ field: 'id', value: userId }],
      update: { email: 'moved@example.com' },
    })
    expect((await t.remove(userId, 'moved@example.com')).body).toMatchObject({
      status: 'completed',
      review: [],
    })
    expect(await t.count('peopleInvitation', 'email', 'new@example.com')).toBe(0)
  })

  it('refuses the wrong caller, target or identity before anything changes', async () => {
    const options: PeopleOptions = {
      ...privacy(),
      permissions: { admin: ['*'], support: ['people.read'] },
      accountDeletion: {
        confirm: recentSignIn(),
        protect: (_ctx, user) => user.email === 'other@example.com',
      },
    }
    const t = await setup(options)
    await t.seed(t.ids.target, 'target@example.com', 'target')
    const support = await t.sessionFor('support@example.com', 'support')
    const member = await t.sessionFor('member@example.com')
    const before = await t.rowsOf(t.ids.target)

    expect((await t.remove(t.ids.target, 'target@example.com', null as never)).status).toBe(401)
    expect((await t.remove(t.ids.target, 'target@example.com', member)).status).toBe(403)
    expect((await t.remove(t.ids.target, 'target@example.com', support)).status).toBe(403)
    expect((await t.call('/people/export', support, { userId: t.ids.target })).status).toBe(403)
    expect((await t.call('/people/deletions', support)).status).toBe(403)

    expect(await t.remove(t.ids.admin, 'admin@example.com')).toMatchObject({
      status: 403,
      body: { code: 'CANNOT_DELETE_SELF' },
    })
    expect(await t.remove(t.ids.other, 'other@example.com')).toMatchObject({
      status: 403,
      body: { code: 'PROTECTED_ACCOUNT' },
    })
    expect(
      await t.remove(await t.idOf('support@example.com'), 'support@example.com'),
    ).toMatchObject({ status: 403, body: { code: 'PROTECTED_ACCOUNT' } })
    // The address changed since the panel read it.
    await t.adapter.update({
      model: 'user',
      where: [{ field: 'id', value: t.ids.target }],
      update: { email: 'moved@example.com' },
    })
    expect(await t.remove()).toMatchObject({ status: 409, body: { code: 'EMAIL_MISMATCH' } })
    // An address is never enough to name an account.
    expect((await t.remove('nobody', 'moved@example.com')).status).toBe(404)

    // A sign-in that is no longer fresh.
    await t.adapter.updateMany({
      model: 'session',
      where: [{ field: 'userId', value: t.ids.admin }],
      update: { createdAt: new Date(Date.now() - 3_600_000) },
    })
    expect(await t.remove(t.ids.target, 'moved@example.com')).toMatchObject({
      status: 403,
      body: { code: 'CONFIRMATION_REQUIRED' },
    })

    expect(await t.rowsOf(t.ids.target)).toEqual(before)
    expect(await t.count('peopleDeletion', 'userId', t.ids.target)).toBe(0)
    expect(await t.signIn('moved@example.com')).toBe(200)
  })

  it('changes nothing when the host cannot delete accounts', async () => {
    const t = await setup({ ...privacy(), directory: betterAuthUserDirectory() })
    await t.seed(t.ids.target, 'target@example.com', 'target')
    const plan = await t.call(`/people/account?userId=${t.ids.target}`)
    expect(plan.body.deletion).toMatchObject({
      blocker: 'missing-provider',
      missing: ['directory.deleteUser'],
    })
    expect(await t.remove()).toMatchObject({
      status: 409,
      body: { code: 'DELETION_UNAVAILABLE' },
    })
    expect((await t.rowsOf(t.ids.target)).peopleNote).toBe(1)
    expect(await t.signIn('target@example.com')).toBe(200)
  })

  it('changes nothing when an installed add-on cannot purge', async () => {
    const old = feedback()
    delete (old.definition as { api?: unknown }).api
    const harness = await createHarness(people(privacy()), { extraPlugins: [old] })
    const admin = await harness.sessionFor('admin@example.com', 'admin')
    await harness.sessionFor('target@example.com')
    const { id } = harness.sqlite
      .prepare('SELECT id FROM user WHERE email = ?')
      .get('target@example.com') as { id: string }
    const response = await harness.post(
      '/people/delete',
      { userId: id, email: 'target@example.com' },
      { cookie: admin.get('cookie')!, origin: harness.ORIGIN },
    )
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      code: 'DELETION_UNAVAILABLE',
      missing: 'feedback.purgeUser',
    })
    expect(harness.sqlite.prepare('SELECT count(*) AS n FROM peopleDeletion').get()).toEqual({
      n: 0,
    })
  })

  it('stops where the host fails, stays blocked, and resumes to completion', async () => {
    const options = privacy()
    const real = options.directory!.deleteUser!
    const deleteUser = vi
      .fn(real)
      .mockRejectedValueOnce(new Error('the host is down'))
      // A delete that does nothing and says nothing.
      .mockResolvedValueOnce(undefined)
    options.directory!.deleteUser = deleteUser
    const t = await setup(options)
    await t.seed(t.ids.target, 'target@example.com', 'target')

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await t.remove()).toMatchObject({
        status: 200,
        body: { status: 'incomplete', stage: 'account' },
      })
      expect(await t.count('user', 'id', t.ids.target)).toBe(1)
      expect(await t.signIn('target@example.com')).not.toBe(200)
      expect((await t.call('/get-session', t.targetSession)).body).toBeNull()
    }
    const pending = await t.call('/people/deletions')
    expect(pending.body.deletions).toEqual([
      expect.objectContaining({
        userId: t.ids.target,
        status: 'incomplete',
        stage: 'account',
        account: { email: 'target@example.com', name: 'Person' },
      }),
    ])

    const done = await t.remove()
    expect(done.body).toMatchObject({
      status: 'completed',
      operationId: pending.body.deletions[0].operationId,
    })
    expect((await t.call('/people/deletions')).body.deletions).toEqual([])
    const operations = deleteUser.mock.calls.map(([, input]) => input.operationId)
    expect(new Set(operations).size).toBe(1)
  })

  it('finishes by id alone when the host account is already gone', async () => {
    const options = privacy()
    const real = options.directory!.deleteUser!
    const deleteUser = vi.fn(real).mockImplementationOnce(async (ctx, input) => {
      await real(ctx, input)
      throw new Error('the answer was lost')
    })
    options.directory!.deleteUser = deleteUser
    const t = await setup(options)
    expect((await t.remove()).body).toMatchObject({ status: 'incomplete', stage: 'account' })
    expect(await t.count('user', 'id', t.ids.target)).toBe(0)
    const done = await t.remove(t.ids.target, '')
    expect(done.body).toMatchObject({ status: 'completed' })
    // Asked again with the account gone, so the host can remove what it left behind.
    expect(deleteUser).toHaveBeenCalledTimes(2)
  })

  it('stops when a store keeps rows it was asked to delete', async () => {
    const t = await setup()
    await t.seed(t.ids.target, 'target@example.com', 'target')
    t.sqlite.exec(
      'CREATE TRIGGER keep BEFORE DELETE ON earlyAccess BEGIN SELECT RAISE(IGNORE); END',
    )
    expect((await t.remove()).body).toMatchObject({ status: 'incomplete', stage: 'early-access' })
    expect(await t.count('user', 'id', t.ids.target)).toBe(1)
    t.sqlite.exec('DROP TRIGGER keep')
    expect((await t.remove()).body).toMatchObject({ status: 'completed' })
  })

  it('runs one attempt at a time', async () => {
    const options = privacy()
    const deleteUser = vi.spyOn(options.directory!, 'deleteUser' as never)
    const t = await setup(options)
    const answers = await Promise.all([t.remove(), t.remove(), t.remove()])
    const statuses = answers.map((answer) => answer.body.status ?? answer.body.code)
    expect(statuses).toContain('completed')
    for (const status of statuses) {
      expect(['completed', 'DELETION_IN_PROGRESS']).toContain(status)
    }
    expect(deleteUser).toHaveBeenCalledTimes(1)
  })
})

describe('records not proven to be the account’s', () => {
  const day = 86_400_000
  const cases: [string, Record<string, unknown>, boolean?][] = [
    ['the address was never verified', {}, false],
    ['the entry is older than the account', { createdAt: new Date(Date.now() - day) }],
    ['the entry carries another address', { email: 'before@example.com' }],
    ['the entry shares the address and no account', { userId: null }],
  ]

  it.each(cases)(
    'neither exports nor deletes a waitlist entry when %s',
    async (_name, patch, verified = true) => {
      const t = await setup()
      const { entry } = await t.seed(t.ids.target, 'target@example.com', 'target')
      if (Object.keys(patch).length > 0) {
        await t.adapter.update({
          model: 'waitlistEntry',
          where: [{ field: 'id', value: entry }],
          update: patch,
        })
      }
      if (!verified) {
        t.sqlite.prepare('UPDATE user SET emailVerified = 0 WHERE id = ?').run(t.ids.target)
      }
      const left = [{ module: 'waitlist', id: entry }]

      const plan = await t.call(`/people/account?userId=${t.ids.target}`)
      expect(plan.body.deletion.review).toEqual(left)
      const prepared = await t.call('/people/export', t.admin, { userId: t.ids.target })
      expect(prepared.body).toMatchObject({ complete: false, review: left })
      expect(prepared.body.modules).toContainEqual({ id: 'waitlist', status: 'needs-review' })
      const download = await t.call('/people/export/download', t.admin, {
        token: prepared.body.token,
      })
      expect(download.body.review).toEqual(left)
      expect(JSON.stringify(download.body)).not.toContain('source-target')

      expect((await t.remove()).body).toMatchObject({ status: 'completed', review: left })
      expect(await t.count('waitlistEntry', 'id', entry)).toBe(1)
      // Still named once the account, and with it the address, is gone.
      expect((await t.remove()).body.review).toEqual(left)
    },
  )
})

describe('a deletion that finished', () => {
  it('is never reopened, and does not report a restored account as deleted', async () => {
    const t = await setup()
    const row = t.sqlite.prepare('SELECT * FROM user WHERE id = ?').get(t.ids.target) as any
    expect((await t.remove()).body.status).toBe('completed')
    const columns = Object.keys(row)
    t.sqlite
      .prepare(`INSERT INTO user (${columns.join()}) VALUES (${columns.map(() => '?').join()})`)
      .run(...columns.map((column) => row[column]))

    expect(await t.remove()).toMatchObject({ status: 409, body: { code: 'ACCOUNT_RESTORED' } })
    expect(await t.count('user', 'id', t.ids.target)).toBe(1)
    expect(t.sqlite.prepare('SELECT status FROM peopleDeletion').get()).toEqual({
      status: 'completed',
    })
  })

  it('keeps its outcome when another attempt finishes it mid-request', async () => {
    const options = privacy()
    const deleteUser = vi.spyOn(options.directory!, 'deleteUser' as never)
    let meanwhile: (() => Promise<unknown>) | null = null
    const fresh = recentSignIn()
    options.accountDeletion!.confirm = async (ctx: any, input) => {
      const run = meanwhile
      meanwhile = null
      await run?.()
      return fresh(ctx, input)
    }
    const t = await setup(options)
    let first: any
    meanwhile = async () => {
      first = (await t.remove()).body
    }
    const late = (await t.remove()).body
    expect(late).toEqual(first)
    expect(late.status).toBe('completed')
    expect(deleteUser).toHaveBeenCalledTimes(1)
  })
})

describe('a deletion the host does not carry out', () => {
  it('stays incomplete while a delete hook keeps the sign-in methods', async () => {
    let refuse = true
    const t = await setup(privacy(), {
      databaseHooks: { account: { delete: { before: async () => !refuse } } },
    })
    // Without cascades, what the hook keeps stays visible.
    t.sqlite.exec('PRAGMA foreign_keys = OFF')
    expect((await t.remove()).body).toMatchObject({ status: 'incomplete', stage: 'account' })
    expect(await t.count('account', 'userId', t.ids.target)).toBe(1)
    refuse = false
    expect((await t.remove()).body).toMatchObject({ status: 'completed' })
    expect(await t.count('account', 'userId', t.ids.target)).toBe(0)
  })

  it('stays incomplete while a cached session outlives its delete', async () => {
    const values = new Map<string, string>()
    let broken = false
    const t = await setup(privacy(), {
      secondaryStorage: {
        get: async (key) => values.get(key) ?? null,
        set: async (key, value) => void values.set(key, value),
        // Says nothing and does nothing.
        delete: async (key) => void (broken || values.delete(key)),
      },
    })
    expect((await t.call('/get-session', t.targetSession)).body).not.toBeNull()
    broken = true
    // Blocking ends the sessions too, so it stops there.
    expect((await t.remove()).body).toMatchObject({ status: 'incomplete', stage: 'suspend' })
    expect((await t.call('/get-session', t.targetSession)).body).toBeNull()
    broken = false
    expect((await t.remove()).body).toMatchObject({ status: 'completed' })
  })

  it('makes a timed block permanent before anything is removed', async () => {
    const options = privacy()
    options.directory!.deleteUser = vi.fn().mockRejectedValue(new Error('the host is down'))
    const t = await setup(options)
    t.sqlite
      .prepare('UPDATE user SET banned = 1, banExpires = ? WHERE id = ?')
      .run(new Date(Date.now() + 3_600_000).toISOString(), t.ids.target)
    expect((await t.remove()).body).toMatchObject({ status: 'incomplete', stage: 'account' })
    expect(
      t.sqlite.prepare('SELECT banned, banExpires FROM user WHERE id = ?').get(t.ids.target),
    ).toEqual({ banned: 1, banExpires: null })
  })

  it('refuses a confirmation from another admin’s session', async () => {
    const fresh = recentSignIn()
    const t = await setup({
      ...privacy(),
      accountDeletion: {
        confirm: (ctx: any, input) => fresh(ctx, { ...input, actorId: 'another-admin' }),
      },
    })
    expect(await t.remove()).toMatchObject({
      status: 403,
      body: { code: 'CONFIRMATION_REQUIRED' },
    })
  })
})

describe('what an export leaves out', () => {
  it('never carries an admin’s note or a server-only field of a request', async () => {
    const t = await setup(privacy(), {}, [
      earlyAccess({
        features: ['beta'],
        additionalFields: {
          company: { type: 'string', required: false },
          verdict: { type: 'string', required: false, input: false },
        },
      }),
    ])
    const granted = await t.call('/early-access/grant', t.admin, {
      userId: t.ids.target,
      feature: 'beta',
      note: 'staff suspect a duplicate',
    })
    expect(granted.status).toBe(200)
    await t.adapter.updateMany({
      model: 'earlyAccess',
      where: [{ field: 'userId', value: t.ids.target }],
      update: { company: 'Acme', verdict: 'risky' },
    })
    const prepared = await t.call('/people/export', t.admin, { userId: t.ids.target })
    const download = await t.call('/people/export/download', t.admin, {
      token: prepared.body.token,
    })
    const text = JSON.stringify(download.body)
    expect(text).toContain('Acme')
    expect(text).not.toContain('staff suspect a duplicate')
    expect(text).not.toContain('risky')
    expect(download.body.excluded).toContain('request-notes')
  })

  it('says so when there are more sign-in methods than it lists', async () => {
    const t = await setup()
    const now = new Date()
    for (let i = 0; i < 100; i++) {
      await t.create('account', {
        userId: t.ids.target,
        providerId: `provider-${i}`,
        accountId: `id-${i}`,
        createdAt: now,
        updatedAt: now,
      })
    }
    const prepared = await t.call('/people/export', t.admin, { userId: t.ids.target })
    expect(prepared.body.complete).toBe(false)
    expect(prepared.body.modules).toContainEqual({ id: 'account', status: 'truncated' })
  })
})

describe('without the opt-ins', () => {
  it('serves no route, adds no table and reports no capability', async () => {
    const t = await setup({ tags: true, notes: true })
    expect((await t.call(`/people/account?userId=${t.ids.target}`)).status).toBe(404)
    expect((await t.call('/people/export', t.admin, { userId: t.ids.target })).status).toBe(404)
    expect((await t.remove()).status).toBe(404)
    const config = await t.call('/people/config')
    expect(config.body).not.toHaveProperty('canExport')
    expect(config.body).not.toHaveProperty('canDelete')
    expect(() => t.sqlite.prepare('SELECT * FROM peopleDeletion')).toThrow()
  })

  it('refuses deletion without a way to tell who is staff', () => {
    expect(() =>
      people({ accountDeletion: { confirm: () => true }, access: { policies: [] } as never }),
    ).toThrow(/protect/)
  })
})
