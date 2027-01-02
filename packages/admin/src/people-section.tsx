import type { ApiError } from '@admin-kit/core/client'
import type {
  ListedInvitation,
  ListedPerson,
  PeopleApi,
  PeopleConfig,
  PeopleList,
  UserStatus,
} from '@admin-kit/people/client'
import {
  ActionBanner,
  ActionMenu,
  Avatar,
  Badge,
  Button,
  ButtonRow,
  Card,
  Cluster,
  ConfirmDialog,
  CopyField,
  Dialog,
  Drawer,
  DrawerBody,
  EmptyState,
  EntityList,
  EntityRow,
  FieldRow,
  FilterBar,
  FilterField,
  FormField,
  Input,
  PanelContent,
  SectionHeader,
  Select,
  Stack,
  StatTile,
  TablePagination,
  TableSkeleton,
  TabPanel,
  Tabs,
  Text,
  Textarea,
  TileRow,
  useAdminKit,
  useToast,
  type ActionMenuItem,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BlockDialog, type Block } from './block-dialog'
import { formatDate, formatInstant } from './format'
import { actionIcon, allows } from './helpers'
import { PersonActivity } from './person-activity'

/** What a host's renderer may do after it changed something. */
export type PeopleRenderHelpers = { refresh: () => void }

/** The host's slots on a person: plans, subscriptions, business data. */
export type PeopleRenderers = {
  /** On the right of a row. Without it, the simple values of `meta` show as badges. */
  renderRowMeta?: (person: ListedPerson) => ReactNode
  /** Controls in a row, beside the menu. */
  renderRowActions?: (person: ListedPerson, helpers: PeopleRenderHelpers) => ReactNode
  /** In the person's drawer. Without it, the simple values of `meta` show as rows. */
  renderUserDetail?: (person: ListedPerson, helpers: PeopleRenderHelpers) => ReactNode
}

export type PeopleSectionProps = {
  api: PeopleApi
  config: PeopleConfig
  /** Called with the number of pending invitations whenever the counts load. */
  onPendingChange?: (pending: number) => void
} & PeopleRenderers

const PAGE = 25
/** The most pending invitations the drawer lists. */
const PENDING_LIMIT = 200

const STATUS_TONE = { active: 'positive', inactive: 'neutral', blocked: 'danger' } as const

type Filter = UserStatus | 'all'

type Confirm =
  | { kind: 'status'; person: ListedPerson; status: UserStatus }
  | { kind: 'action'; person: ListedPerson; actionId: string; label: string }
  | { kind: 'revoke'; invitation: ListedInvitation }

const nameOf = (person: ListedPerson) => person.name || person.email

/** The values of `meta` that read as text, for a host with no renderer of its own. */
function simpleMeta(meta: ListedPerson['meta']): [string, string][] {
  return Object.entries(meta ?? {}).flatMap(([key, value]) =>
    ['string', 'number', 'boolean'].includes(typeof value) && value !== ''
      ? [[key, String(value)] as [string, string]]
      : [],
  )
}

/** The drawer's two views of one person. */
function PersonTabs({ overview, activity }: { overview: ReactNode; activity: ReactNode }) {
  const { t } = useAdminKit()
  const [tab, setTab] = useState<'overview' | 'activity'>('overview')
  return (
    <Tabs
      aria-label={t('people.tabs.label')}
      value={tab}
      onValueChange={setTab}
      items={[
        { value: 'overview', label: t('people.tabs.overview') },
        { value: 'activity', label: t('people.tabs.activity') },
      ]}
    >
      <TabPanel value="overview" spaced>
        <Stack gap="xl">{overview}</Stack>
      </TabPanel>
      <TabPanel value="activity" spaced>
        {activity}
      </TabPanel>
    </Tabs>
  )
}

export function PeopleSection({
  api,
  config: initialConfig,
  onPendingChange,
  renderRowMeta,
  renderRowActions,
  renderUserDetail,
}: PeopleSectionProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()

  const [config, setConfig] = useState(initialConfig)
  const [status, setStatus] = useState<Filter>('all')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  // The cursor of each page visited, for a directory that reports no total.
  const [cursors, setCursors] = useState<string[]>([])
  const [list, setList] = useState<PeopleList | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [detail, setDetail] = useState<ListedPerson | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [inviting, setInviting] = useState(false)
  const [pendingOpen, setPendingOpen] = useState(false)
  const [invitations, setInvitations] = useState<ListedInvitation[] | null>(null)
  const [invitationsError, setInvitationsError] = useState<string | null>(null)

  const rewind = useCallback(() => {
    setOffset(0)
    setCursors([])
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim()
      if (next === search) return
      setSearch(next)
      rewind()
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput, search, rewind])

  const notifyPending = useRef(onPendingChange)
  notifyPending.current = onPendingChange

  const cursor = cursors.at(-1)
  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const loadList = useCallback(async () => {
    const id = ++requestId.current
    const result = await api.list({
      limit: PAGE,
      offset,
      ...(cursor ? { cursor } : {}),
      ...(search ? { search } : {}),
      ...(status === 'all' ? {} : { status }),
    })
    if (id !== requestId.current) return
    if (result.error) {
      setError(result.error)
      return
    }
    setError(null)
    // A change can empty the page being shown: go back to the last one there is.
    const { total: found } = result.data
    if (found !== null && offset > 0 && offset >= found) {
      setOffset(Math.max(0, Math.floor((found - 1) / PAGE) * PAGE))
      return
    }
    setList(result.data)
    // The open drawer follows the fresh row; one that left the filter keeps its snapshot.
    setDetail((current) =>
      current ? (result.data.users.find((user) => user.id === current.id) ?? current) : null,
    )
  }, [api, offset, cursor, search, status])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const loadConfig = useCallback(async () => {
    const result = await api.config()
    if (!result.data) return
    setConfig(result.data)
    const pending = result.data.counts.pendingInvitations
    if (pending !== null) notifyPending.current?.(pending)
  }, [api])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  const loadInvitations = useCallback(async () => {
    const result = await api.invitations({ status: 'pending', limit: PENDING_LIMIT })
    if (result.error) return setInvitationsError(result.error.message)
    setInvitationsError(null)
    setInvitations(result.data.invitations)
  }, [api])

  useEffect(() => {
    if (pendingOpen) void loadInvitations()
  }, [pendingOpen, loadInvitations])

  const refresh = useCallback(() => {
    void loadList()
    void loadConfig()
  }, [loadList, loadConfig])

  const { counts } = config
  const dash = t('common.none')
  // A directory that counts by status says which statuses it has.
  const counted = counts.activeUsers !== null
  const has = {
    inactive: !counted || counts.inactiveUsers !== null,
    blocked: !counted || counts.blockedUsers !== null,
  }
  const statuses: Filter[] = [
    'all',
    'active',
    ...(has.inactive ? (['inactive'] as const) : []),
    ...(has.blocked ? (['blocked'] as const) : []),
  ]
  const statusLabel = (value: Filter) => t(`people.status.${value}`)
  const filterBy = (value: Filter) => {
    setStatus(value)
    rewind()
  }
  const userTiles = (
    [
      ['all', counts.totalUsers],
      ['active', counts.activeUsers],
      ['inactive', counts.inactiveUsers],
      ['blocked', counts.blockedUsers],
    ] as const
  ).filter((tile): tile is [Filter, number] => tile[1] !== null)

  const statusItems = (person: ListedPerson): ActionMenuItem[] =>
    !config.canSetStatus
      ? []
      : [
          ...(person.status !== 'active'
            ? [
                {
                  id: 'activate',
                  label: t('people.activate'),
                  icon: 'user-check' as const,
                  onSelect: () => setConfirm({ kind: 'status', person, status: 'active' }),
                },
              ]
            : []),
          ...(person.status !== 'blocked' && has.blocked
            ? [
                {
                  id: 'block',
                  label: t('people.block'),
                  icon: 'ban' as const,
                  tone: 'danger' as const,
                  onSelect: () => setConfirm({ kind: 'status', person, status: 'blocked' }),
                },
              ]
            : []),
        ]

  const menuItems = (person: ListedPerson): ActionMenuItem[] => [
    ...config.actions.map((action) => ({
      id: `action:${action.id}`,
      label: action.label,
      icon: actionIcon(action.id),
      onSelect: () =>
        setConfirm({ kind: 'action', person, actionId: action.id, label: action.label }),
    })),
    ...statusItems(person),
  ]

  const personOverview = (detail: ListedPerson) => (
    <>
      <FieldRow label={t('people.field.email')} mono>
        {detail.email}
      </FieldRow>
      <FieldRow label={t('people.field.id')} mono>
        {detail.id}
      </FieldRow>
      <FieldRow label={t('people.field.status')}>
        {config.canSetStatus ? (
          <Select
            size="sm"
            aria-label={t('people.statusOf', { name: nameOf(detail) })}
            value={detail.status}
            options={statuses
              .filter((value) => value !== 'all')
              .map((value) => ({ value, label: statusLabel(value) }))}
            onValueChange={(next) => {
              if (next !== detail.status) {
                setConfirm({ kind: 'status', person: detail, status: next as UserStatus })
              }
            }}
          />
        ) : (
          <Badge tone={STATUS_TONE[detail.status]} dot>
            {statusLabel(detail.status)}
          </Badge>
        )}
      </FieldRow>
      {detail.status === 'blocked' && (detail.banExpiresAt || config.canSetBlockExpiry) ? (
        <FieldRow label={t('people.field.blockedUntil')}>
          {detail.banExpiresAt
            ? formatInstant(detail.banExpiresAt, locale)
            : t('people.blockDialog.permanent')}
        </FieldRow>
      ) : null}
      {detail.status === 'blocked' && detail.banReason ? (
        <FieldRow label={t('people.field.blockReason')}>{detail.banReason}</FieldRow>
      ) : null}
      <FieldRow label={t('people.field.created')}>
        {formatDate(detail.createdAt, locale) ?? dash}
      </FieldRow>
      {detail.role ? <FieldRow label={t('people.field.role')}>{detail.role}</FieldRow> : null}
      {detail.emailVerified !== undefined ? (
        <FieldRow label={t('people.field.emailVerified')}>
          {t(detail.emailVerified ? 'common.yes' : 'common.no')}
        </FieldRow>
      ) : null}
      {detail.lastActiveAt ? (
        <FieldRow label={t('people.field.lastActive')}>
          {formatDate(detail.lastActiveAt, locale)}
        </FieldRow>
      ) : null}
      {config.actions.length > 0 ? (
        <ButtonRow>
          {config.actions.map((action) => (
            <Button
              key={action.id}
              size="sm"
              iconLeft={actionIcon(action.id)}
              onClick={() =>
                setConfirm({
                  kind: 'action',
                  person: detail,
                  actionId: action.id,
                  label: action.label,
                })
              }
            >
              {action.label}
            </Button>
          ))}
        </ButtonRow>
      ) : null}
      {renderUserDetail
        ? renderUserDetail(detail, { refresh })
        : simpleMeta(detail.meta).map(([key, value]) => (
            <FieldRow key={key} label={key}>
              {value}
            </FieldRow>
          ))}
    </>
  )

  /** Throws so the dialog stays open and shows why. */
  async function runConfirmed(request: Confirm, block: Block = {}) {
    if (request.kind === 'revoke') {
      const result = await api.revoke([request.invitation.id])
      if (result.error) throw new Error(result.error.message)
      toast(
        result.data.revoked.length > 0
          ? {
              tone: 'info',
              title: t('people.toast.revoked', { email: request.invitation.email }),
            }
          : { tone: 'warning', title: t('people.toast.notPending') },
      )
      void loadInvitations()
      void loadConfig()
      return
    }
    const name = nameOf(request.person)
    if (request.kind === 'status') {
      const result = await api.setStatus({
        userId: request.person.id,
        status: request.status,
        ...block,
      })
      if (result.error) {
        // A failed change can still be stored (SESSIONS_NOT_ENDED): show what the server has.
        refresh()
        throw new Error(result.error.message)
      }
      toast({
        tone: 'success',
        title: t('people.toast.status', { name, status: statusLabel(request.status) }),
      })
      if (result.data.hookError) {
        toast({
          tone: 'warning',
          title: t('common.hookFailedOne', { hook: 'onStatusChange' }),
          description: result.data.hookError,
        })
      }
      setDetail((current) =>
        current?.id === request.person.id
          ? {
              ...current,
              status: request.status,
              banReason: block.reason ?? null,
              banExpiresAt: block.expiresAt ?? null,
            }
          : current,
      )
    } else {
      const result = await api.runAction(request.actionId, [request.person.id])
      if (result.error) throw new Error(result.error.message)
      const failed = result.data.results.find((item) => !item.ok)
      if (failed) throw new Error(failed.error)
      toast({ tone: 'success', title: t('people.toast.action', { action: request.label, name }) })
    }
    refresh()
  }

  // Blocking asks for a reason and an end date, so it has its own dialog.
  const blocking = confirm?.kind === 'status' && confirm.status === 'blocked' ? confirm : null
  const confirmCopy = !confirm
    ? null
    : confirm.kind === 'revoke'
      ? {
          title: t('people.confirm.revoke.title'),
          body: t('people.confirm.revoke.body', { email: confirm.invitation.email }),
          label: t('people.revoke'),
          tone: 'danger' as const,
        }
      : confirm.kind === 'action'
        ? {
            title: t('people.confirm.action.title', { action: confirm.label }),
            body: t('people.confirm.action.body', {
              action: confirm.label,
              name: nameOf(confirm.person),
            }),
            label: confirm.label,
            tone: 'accent' as const,
          }
        : confirm.status === 'blocked'
          ? null
          : {
              title: t(`people.confirm.${confirm.status}.title`),
              body: t(`people.confirm.${confirm.status}.body`, { name: nameOf(confirm.person) }),
              label: t(confirm.status === 'active' ? 'people.activate' : 'people.deactivate'),
              tone: 'accent' as const,
            }

  const confirmDialog = (
    <>
      <ConfirmDialog
        open={confirm !== null && !blocking}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirmCopy?.title ?? ''}
        description={confirmCopy?.body}
        confirmLabel={confirmCopy?.label ?? ''}
        cancelLabel={t('common.cancel')}
        tone={confirmCopy?.tone}
        onConfirm={() => (confirm ? runConfirmed(confirm) : undefined)}
      />
      <BlockDialog
        open={blocking !== null}
        name={blocking ? nameOf(blocking.person) : ''}
        canSetExpiry={config.canSetBlockExpiry === true}
        onClose={() => setConfirm(null)}
        onConfirm={(block) => (blocking ? runConfirmed(blocking, block) : undefined)}
      />
    </>
  )

  const users = list?.users ?? []
  const total = list?.total ?? null
  // With a total and no cursor, pages are offsets; otherwise only cursors move.
  const byOffset = total !== null && !cursor && list?.nextCursor === null
  const filtered = search !== '' || status !== 'all'
  const pendingCount = counts.pendingInvitations ?? 0
  const canInvite = allows(config, 'people.invite')
  const canRevoke = allows(config, 'people.revoke')
  const metaLine =
    counts.totalUsers === null || counts.activeUsers === null
      ? undefined
      : t(counts.totalUsers === 1 ? 'people.metaOne' : 'people.meta', {
          total: counts.totalUsers,
          active: counts.activeUsers,
        })

  return (
    <PanelContent>
      <SectionHeader title={t('people.title')} meta={metaLine} />
      <Stack gap="lg">
        {config.invitationsEnabled || userTiles.length > 0 ? (
          <TileRow>
            {config.invitationsEnabled ? (
              <>
                <StatTile
                  label={t('people.stats.invitations')}
                  value={counts.totalInvitations ?? dash}
                />
                <StatTile
                  label={t('people.stats.pending')}
                  value={counts.pendingInvitations ?? dash}
                  tone="warning"
                  onClick={() => setPendingOpen(true)}
                />
              </>
            ) : null}
            {userTiles.map(([value, count]) => (
              <StatTile
                key={value}
                label={statusLabel(value)}
                value={count}
                tone={value === 'all' ? undefined : STATUS_TONE[value]}
                selected={status === value}
                onClick={() => filterBy(value)}
              />
            ))}
          </TileRow>
        ) : null}

        {config.invitationsEnabled ? (
          <ActionBanner
            title={t('people.banner.title')}
            description={t(
              config.invitationMode === 'invite-only'
                ? 'people.banner.inviteOnly'
                : 'people.banner.open',
            )}
            actions={
              <>
                {config.signUpUrl ? (
                  <CopyField value={config.signUpUrl} copyLabel={t('people.copySignUp')} mono />
                ) : null}
                <Button variant="ghost" onClick={() => setPendingOpen(true)}>
                  {t('people.pendingButton', { count: pendingCount })}
                </Button>
                {canInvite ? (
                  <Button variant="primary" iconLeft="plus" onClick={() => setInviting(true)}>
                    {t('people.invite')}
                  </Button>
                ) : null}
              </>
            }
          />
        ) : null}

        <FilterBar>
          <FilterField width={270}>
            <Input
              size="sm"
              type="search"
              iconLeft="search"
              aria-label={t('people.search')}
              placeholder={t('people.search')}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </FilterField>
          <FilterField width={164}>
            <Select
              size="sm"
              aria-label={t('people.filterByStatus')}
              value={status}
              options={statuses.map((value) => ({ value, label: statusLabel(value) }))}
              onValueChange={(value) => filterBy(value as Filter)}
            />
          </FilterField>
        </FilterBar>

        {list?.enrichError ? (
          <div role="status">
            <ActionBanner
              title={t('people.enrichError.title')}
              description={t('people.enrichError.body')}
              actions={
                <Button size="sm" onClick={() => void loadList()}>
                  {t('common.retry')}
                </Button>
              }
            />
          </div>
        ) : null}

        {error ? (
          <Card>
            <EmptyState
              icon="cloud-off"
              title={t('panel.error.title')}
              description={error.message || t('panel.error.body')}
              action={<Button onClick={() => void loadList()}>{t('common.retry')}</Button>}
            />
          </Card>
        ) : list === null ? (
          <TableSkeleton label={t('common.loading')} />
        ) : (
          <EntityList
            aria-label={t('people.title')}
            empty={
              <EmptyState
                icon={filtered ? 'search-x' : 'users'}
                title={t(filtered ? 'people.noMatches.title' : 'people.empty.title')}
                description={t(filtered ? 'people.noMatches.body' : 'people.empty.body')}
              />
            }
          >
            {users.map((person) => {
              const items = menuItems(person)
              const extra = renderRowActions?.(person, { refresh })
              const meta = renderRowMeta ? (
                renderRowMeta(person)
              ) : simpleMeta(person.meta).length > 0 ? (
                <Cluster gap="sm">
                  {simpleMeta(person.meta).map(([key, value]) => (
                    <Badge key={key}>{`${key}: ${value}`}</Badge>
                  ))}
                </Cluster>
              ) : null
              return (
                <EntityRow
                  key={person.id}
                  leading={
                    <Avatar name={person.name} email={person.email} src={person.avatarUrl} />
                  }
                  title={nameOf(person)}
                  subtitle={person.name ? person.email : undefined}
                  badge={
                    <Badge tone={STATUS_TONE[person.status]} dot>
                      {statusLabel(person.status)}
                    </Badge>
                  }
                  meta={meta}
                  actions={
                    extra || items.length > 0 ? (
                      <>
                        {extra}
                        {items.length > 0 ? (
                          <ActionMenu
                            label={t('people.actionsFor', { name: nameOf(person) })}
                            items={items}
                          />
                        ) : null}
                      </>
                    ) : null
                  }
                  onClick={() => setDetail(person)}
                />
              )
            })}
          </EntityList>
        )}

        {!list || error ? null : byOffset ? (
          total > PAGE ? (
            <Cluster gap="sm">
              <TablePagination page={{ offset, limit: PAGE, total }} onPageChange={setOffset} />
            </Cluster>
          ) : null
        ) : list.nextCursor !== null || cursors.length > 0 ? (
          <ButtonRow>
            <Button
              size="sm"
              iconLeft="chevron-left"
              disabled={cursors.length === 0}
              onClick={() => setCursors(cursors.slice(0, -1))}
            >
              {t('common.previous')}
            </Button>
            <Button
              size="sm"
              iconRight="chevron-right"
              disabled={list.nextCursor === null}
              onClick={() => {
                if (list.nextCursor !== null) setCursors([...cursors, list.nextCursor])
              }}
            >
              {t('common.next')}
            </Button>
          </ButtonRow>
        ) : null}
      </Stack>

      <Drawer
        open={detail !== null}
        onOpenChange={(open) => !open && setDetail(null)}
        title={detail ? nameOf(detail) : ''}
        description={detail?.name ? detail.email : undefined}
      >
        {detail ? (
          <DrawerBody>
            <Avatar name={detail.name} email={detail.email} src={detail.avatarUrl} size="lg" />
            {config.hasProfile ? (
              // Keyed, so the next person starts on Overview with nothing loaded.
              <PersonTabs
                key={detail.id}
                overview={personOverview(detail)}
                activity={<PersonActivity api={api} userId={detail.id} />}
              />
            ) : (
              personOverview(detail)
            )}
          </DrawerBody>
        ) : null}
        {/* Nested, so the drawer stays open behind it. */}
        {detail ? confirmDialog : null}
      </Drawer>

      <Drawer
        open={pendingOpen}
        onOpenChange={setPendingOpen}
        title={t('people.pending.title')}
        description={t('people.pending.description')}
      >
        <DrawerBody>
          {invitationsError ? (
            <EmptyState
              icon="cloud-off"
              title={invitationsError}
              action={<Button onClick={() => void loadInvitations()}>{t('common.retry')}</Button>}
            />
          ) : invitations === null ? (
            <TableSkeleton label={t('common.loading')} />
          ) : invitations.length === 0 ? (
            <EmptyState icon="mail" title={t('people.pending.empty')} />
          ) : (
            <>
              <EntityList aria-label={t('people.pending.title')}>
                {invitations.map((invitation) => (
                  <EntityRow
                    key={invitation.id}
                    title={invitation.email}
                    subtitle={t('people.pending.invited', {
                      date: formatDate(invitation.createdAt, locale) ?? dash,
                    })}
                    actions={
                      canRevoke ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t('people.revokeFor', { email: invitation.email })}
                          onClick={() => setConfirm({ kind: 'revoke', invitation })}
                        >
                          {t('people.revoke')}
                        </Button>
                      ) : null
                    }
                  />
                ))}
              </EntityList>
              {pendingCount > invitations.length ? (
                <Text muted small>
                  {t('people.pending.more', { shown: invitations.length, total: pendingCount })}
                </Text>
              ) : null}
            </>
          )}
        </DrawerBody>
        {pendingOpen && !detail ? confirmDialog : null}
      </Drawer>

      {!detail && !pendingOpen ? confirmDialog : null}

      <InviteDialog
        api={api}
        open={inviting}
        maxBatchSize={config.maxBatchSize}
        onClose={() => setInviting(false)}
        onInvited={() => {
          void loadConfig()
          void loadList()
        }}
      />
    </PanelContent>
  )
}

function InviteDialog({
  api,
  open,
  maxBatchSize,
  onClose,
  onInvited,
}: {
  api: PeopleApi
  open: boolean
  maxBatchSize: number
  onClose: () => void
  onInvited: () => void
}) {
  const { t } = useAdminKit()
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (!open) return
    setText('')
    setBusy(false)
    setError(undefined)
  }, [open])

  async function submit() {
    const emails = text.split(/[\s,;]+/).filter(Boolean)
    if (emails.length === 0) return setError(t('people.inviteDialog.errorEmpty'))
    if (emails.length > maxBatchSize) {
      return setError(t('people.inviteDialog.errorTooMany', { max: maxBatchSize }))
    }
    setBusy(true)
    setError(undefined)
    const result = await api.invite(emails)
    setBusy(false)
    if (result.error) return setError(result.error.message)
    const { created, skipped, hookFailures } = result.data
    if (created.length > 0) {
      toast({ tone: 'success', title: t('people.toast.invited', { count: created.length }) })
    }
    if (skipped.length > 0) {
      toast({
        tone: 'warning',
        title: t('people.toast.skipped', { count: skipped.length }),
        description: skipped
          .map(({ email, reason }) => `${email}: ${t(`people.skip.${reason}`)}`)
          .join(', '),
      })
    }
    if (hookFailures.length > 0) {
      toast({
        tone: 'warning',
        title: t('people.toast.inviteHookFailed', { count: hookFailures.length }),
        description: hookFailures[0]?.error,
      })
    }
    onInvited()
    onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && !busy && onClose()}
      title={t('people.invite')}
      description={t('people.inviteDialog.description')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('people.inviteDialog.submit')}
          </Button>
        </>
      }
    >
      <FormField label={t('people.inviteDialog.label')} error={error}>
        <Textarea rows={5} value={text} onChange={(event) => setText(event.target.value)} />
      </FormField>
    </Dialog>
  )
}
