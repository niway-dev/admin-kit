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
  Checkbox,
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
  IconButton,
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
  Toolbar,
  ToolbarCount,
  ToolbarSeparator,
  useAdminKit,
  useToast,
  type ActionMenuItem,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BlockDialog, type Block } from './block-dialog'
import { formatDate, formatInstant } from './format'
import { actionIcon, allows } from './helpers'
import { InviteCodes } from './invite-codes'
import {
  GrantDialog,
  MAX_FILTER_TAGS,
  ManageAudiencesDrawer,
  NameDialog,
  TagDialog,
  useAudiences,
  type GrantTargets,
  type PeopleEarlyAccess,
} from './people-audiences'
import { PersonActivity } from './person-activity'
import { PersonNotes } from './person-notes'
import { IncompleteDeletions, PersonPrivacy } from './person-privacy'
import { PersonSessions } from './person-sessions'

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
  /** Offers a bulk grant on a server with `tags: true`. Absent without that add-on. */
  earlyAccess?: PeopleEarlyAccess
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

/** The drawer's views of one person. */
function PersonTabs({
  overview,
  activity,
  notes,
  sessions,
  privacy,
}: {
  overview: ReactNode
  activity: ReactNode
  /** Left out when there are no notes, or this admin may not read them. */
  notes?: ReactNode
  /** Left out when there are no sessions, or this admin may do nothing with them. */
  sessions?: ReactNode
  /** Left out when this admin may neither export nor delete accounts. */
  privacy?: ReactNode
}) {
  const { t } = useAdminKit()
  const [tab, setTab] = useState<'overview' | 'activity' | 'notes' | 'sessions' | 'privacy'>(
    'overview',
  )
  // Notes load when first opened, then stay, so a draft survives a look at another tab.
  const [notesOpened, setNotesOpened] = useState(false)
  return (
    <Tabs
      aria-label={t('people.tabs.label')}
      value={tab}
      onValueChange={(next) => {
        setTab(next)
        if (next === 'notes') setNotesOpened(true)
      }}
      items={[
        { value: 'overview', label: t('people.tabs.overview') },
        { value: 'activity', label: t('people.tabs.activity') },
        ...(notes ? [{ value: 'notes' as const, label: t('people.tabs.notes') }] : []),
        ...(sessions ? [{ value: 'sessions' as const, label: t('people.tabs.sessions') }] : []),
        ...(privacy ? [{ value: 'privacy' as const, label: t('people.tabs.privacy') }] : []),
      ]}
    >
      <TabPanel value="overview" spaced>
        <Stack gap="xl">{overview}</Stack>
      </TabPanel>
      <TabPanel value="activity" spaced>
        {activity}
      </TabPanel>
      {notes ? (
        <TabPanel value="notes" spaced keepMounted={notesOpened}>
          {notes}
        </TabPanel>
      ) : null}
      {sessions ? (
        <TabPanel value="sessions" spaced>
          {sessions}
        </TabPanel>
      ) : null}
      {privacy ? (
        <TabPanel value="privacy" spaced>
          {privacy}
        </TabPanel>
      ) : null}
    </Tabs>
  )
}

export function PeopleSection({
  api,
  config: initialConfig,
  onPendingChange,
  earlyAccess,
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

  const tagsEnabled = config.tagsEnabled === true
  const audiences = useAudiences(api, tagsEnabled)
  const [tagFilter, setTagFilter] = useState<string[]>([])
  const [segmentId, setSegmentId] = useState('')
  // Who is ticked, across pages, with the name to show for each.
  const [selected, setSelected] = useState<ReadonlyMap<string, string>>(new Map())
  const [tagging, setTagging] = useState<'add' | 'remove' | null>(null)
  const [managing, setManaging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [granting, setGranting] = useState<(() => Promise<GrantTargets>) | null>(null)
  // The filter the rows on screen answer: ticking is off until they match it.
  const [listed, setListed] = useState('')
  // Counts deletion attempts, so the list of unfinished ones is read again.
  const [deletionRuns, setDeletionRuns] = useState(0)

  // A selection belongs to the filter it was made in.
  const rewind = useCallback(() => {
    setOffset(0)
    setCursors([])
    setSelected(new Map())
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim()
      if (next === search) return
      setSearch(next)
      setSegmentId('')
      rewind()
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput, search, rewind])

  const notifyPending = useRef(onPendingChange)
  notifyPending.current = onPendingChange

  const cursor = cursors.at(-1)
  const tags = tagFilter.join(',')
  const filterKey = JSON.stringify([search, status, tags])
  const failedText = t('common.requestFailed')
  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const loadList = useCallback(async () => {
    const id = ++requestId.current
    const result = await api
      .list({
        limit: PAGE,
        offset,
        ...(cursor ? { cursor } : {}),
        ...(search ? { search } : {}),
        ...(status === 'all' ? {} : { status }),
        ...(tags ? { tags } : {}),
      })
      // A dropped connection rejects instead of answering with an error.
      .catch((failure: unknown) => ({
        data: null,
        error: {
          status: 0,
          code: 'NETWORK',
          message: failure instanceof Error ? failure.message : failedText,
        },
      }))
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
    setListed(JSON.stringify([search, status, tags]))
    // The open drawer follows the fresh row; one that left the filter keeps its snapshot.
    setDetail((current) =>
      current ? (result.data.users.find((user) => user.id === current.id) ?? current) : null,
    )
  }, [api, offset, cursor, search, status, tags, failedText])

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

  const deletionRan = useCallback(() => {
    setDeletionRuns((value) => value + 1)
    refresh()
  }, [refresh])
  const accountDeleted = useCallback(
    (userId: string, keepOpen?: boolean) => {
      // Only this account's drawer closes: another may have been opened meanwhile.
      if (!keepOpen) setDetail((current) => (current?.id === userId ? null : current))
      setSelected((current) => {
        const next = new Map(current)
        next.delete(userId)
        return next
      })
      deletionRan()
    },
    [deletionRan],
  )

  const privacyOf = (person: ListedPerson) =>
    config.canExport || config.canDelete ? (
      <PersonPrivacy
        api={api}
        userId={person.id}
        name={nameOf(person)}
        email={person.email}
        onChanged={deletionRan}
        onDeleted={accountDeleted}
      />
    ) : null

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
    setSegmentId('')
    rewind()
  }
  const filterByTags = (next: string[]) => {
    setTagFilter(next)
    setSegmentId('')
    rewind()
  }
  const applySegment = (id: string) => {
    const segment = audiences.segments.find((candidate) => candidate.id === id)
    setSegmentId(segment?.id ?? '')
    setStatus(segment?.status ?? 'all')
    setSearchInput(segment?.search ?? '')
    setSearch(segment?.search ?? '')
    setTagFilter(segment?.tagIds ?? [])
    rewind()
  }
  const tagName = (id: string) =>
    audiences.tags.find((tag) => tag.id === id)?.name ??
    (audiences.loaded ? t('people.tags.deleted') : '…')
  // People who left the filtered list must not stay ticked, out of sight.
  const dropSelectionIfFiltered = (tagIds: string[]) => {
    if (tagIds.some((id) => tagFilter.includes(id))) setSelected(new Map())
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
  const filtered = search !== '' || status !== 'all' || tagFilter.length > 0
  const pendingCount = counts.pendingInvitations ?? 0
  const canInvite = allows(config, 'people.invite')
  const canRevoke = allows(config, 'people.revoke')
  const canTag = tagsEnabled && allows(config, 'people.tags')
  // Early Access decides: its own permission, and a server that has the bulk route.
  const granter =
    tagsEnabled &&
    earlyAccess?.config.hasBulkGrant === true &&
    allows(earlyAccess.config, 'early-access.grant')
      ? earlyAccess
      : null
  const selectable = canTag || granter !== null
  // A search still waiting to be sent: actions on the filter would use the old one.
  const stale = listed !== filterKey || searchInput.trim() !== search
  const pageSelected = users.length > 0 && users.every((person) => selected.has(person.id))
  const select = (people: ListedPerson[], checked: boolean) =>
    setSelected((current) => {
      const next = new Map(current)
      for (const person of people) {
        if (checked) next.set(person.id, nameOf(person))
        else next.delete(person.id)
      }
      return next
    })
  const grantSelected = () => {
    const targets = { userIds: [...selected.keys()], names: selected }
    setGranting(() => () => Promise.resolve(targets))
  }
  const grantMatching = () => {
    const query = {
      ...(search ? { search } : {}),
      ...(status === 'all' ? {} : { status }),
      ...(tags ? { tags } : {}),
    }
    setGranting(() => async () => {
      const result = await api.segmentTargets(query)
      if (result.error) throw new Error(result.error.message)
      return {
        userIds: result.data.userIds,
        names: new Map(
          result.data.people.map((person) => [person.id, person.name || person.email]),
        ),
      }
    })
  }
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

        {config.canDelete ? (
          <IncompleteDeletions
            api={api}
            version={deletionRuns}
            onChanged={refresh}
            onDeleted={accountDeleted}
          />
        ) : null}

        {config.inviteCodesEnabled &&
        (allows(config, 'people.invite-codes.read') ||
          allows(config, 'people.invite-codes.create')) ? (
          <InviteCodes
            api={api}
            maxUses={config.maxCodeUses ?? 1}
            maxExpiry={config.maxCodeExpiry}
            canList={allows(config, 'people.invite-codes.read')}
            canCreate={allows(config, 'people.invite-codes.create')}
            canRevoke={allows(config, 'people.invite-codes.revoke')}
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
          {tagsEnabled ? (
            <>
              <FilterField width={164}>
                <Select
                  size="sm"
                  aria-label={t('people.tags.filter')}
                  placeholder={t('people.tags.filter')}
                  value=""
                  disabled={tagFilter.length >= MAX_FILTER_TAGS}
                  options={audiences.tags
                    .filter((tag) => !tagFilter.includes(tag.id))
                    .map((tag) => ({ value: tag.id, label: tag.name }))}
                  onValueChange={(id) => id && filterByTags([...tagFilter, id])}
                />
              </FilterField>
              <FilterField width={180}>
                <Select
                  size="sm"
                  aria-label={t('people.segment.select')}
                  value={segmentId}
                  options={[
                    { value: '', label: t('people.segment.none') },
                    ...audiences.segments.map((segment) => ({
                      value: segment.id,
                      label: segment.name,
                    })),
                  ]}
                  onValueChange={applySegment}
                />
              </FilterField>
            </>
          ) : null}
        </FilterBar>

        {tagsEnabled ? (
          <Cluster gap="sm">
            {tagFilter.map((id) => (
              <Button
                key={id}
                size="sm"
                iconRight="x"
                aria-label={t('people.tags.removeFilter', { name: tagName(id) })}
                onClick={() => filterByTags(tagFilter.filter((other) => other !== id))}
              >
                {tagName(id)}
              </Button>
            ))}
            {selectable && users.length > 0 ? (
              <Checkbox
                label={t('common.selectAll')}
                checked={pageSelected}
                disabled={stale}
                onCheckedChange={(checked) => select(users, checked)}
              />
            ) : null}
            {canTag && filtered ? (
              <Button size="sm" variant="ghost" disabled={stale} onClick={() => setSaving(true)}>
                {t('people.segment.save')}
              </Button>
            ) : null}
            {canTag ? (
              <Button size="sm" variant="ghost" onClick={() => setManaging(true)}>
                {t('people.tags.manage')}
              </Button>
            ) : null}
            {granter && filtered ? (
              <Button size="sm" disabled={stale || list?.incomplete} onClick={grantMatching}>
                {t('people.grantMatching')}
              </Button>
            ) : null}
          </Cluster>
        ) : null}

        {audiences.error ? (
          <div role="alert">
            <ActionBanner
              title={t('people.tags.loadError')}
              description={audiences.error}
              actions={
                <Button size="sm" onClick={() => void audiences.reload()}>
                  {t('common.retry')}
                </Button>
              }
            />
          </div>
        ) : null}

        {list?.incomplete && !error ? (
          <div role="status">
            <ActionBanner
              title={t('people.incomplete.title')}
              description={t('people.incomplete.body', { limit: config.segmentLimit ?? 0 })}
            />
          </div>
        ) : null}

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
                    selectable ? (
                      <Cluster gap="sm">
                        <Checkbox
                          aria-label={t('common.selectRow', { label: nameOf(person) })}
                          checked={selected.has(person.id)}
                          disabled={stale}
                          onCheckedChange={(checked) => select([person], checked)}
                        />
                        <Avatar name={person.name} email={person.email} src={person.avatarUrl} />
                      </Cluster>
                    ) : (
                      <Avatar name={person.name} email={person.email} src={person.avatarUrl} />
                    )
                  }
                  selected={selected.has(person.id)}
                  title={nameOf(person)}
                  subtitle={person.name ? person.email : undefined}
                  badge={
                    <Cluster gap="sm">
                      <Badge tone={STATUS_TONE[person.status]} dot>
                        {statusLabel(person.status)}
                      </Badge>
                      {tagsEnabled
                        ? person.tagIds?.map((id) => <Badge key={id}>{tagName(id)}</Badge>)
                        : null}
                    </Cluster>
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
                {...(config.notesEnabled && allows(config, 'people.notes.read')
                  ? {
                      notes: (
                        <PersonNotes
                          api={api}
                          userId={detail.id}
                          canWrite={allows(config, 'people.notes.write')}
                        />
                      ),
                    }
                  : {})}
                {...(config.canListSessions || config.canRevokeAllSessions
                  ? {
                      sessions: (
                        <PersonSessions
                          api={api}
                          userId={detail.id}
                          name={nameOf(detail)}
                          email={detail.email}
                          canList={config.canListSessions === true}
                          canRevoke={config.canRevokeSession === true}
                          canRevokeAll={config.canRevokeAllSessions === true}
                        />
                      ),
                    }
                  : {})}
                privacy={privacyOf(detail)}
              />
            ) : (
              <>
                {personOverview(detail)}
                {privacyOf(detail)}
              </>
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

      {selected.size > 0 ? (
        <Toolbar label={t('common.bulkActions')}>
          <ToolbarCount count={selected.size} label={t('common.selected')} />
          {canTag ? (
            <>
              <Button size="sm" variant="primary" onClick={() => setTagging('add')}>
                {t('people.tags.add')}
              </Button>
              <Button size="sm" onClick={() => setTagging('remove')}>
                {t('people.tags.remove')}
              </Button>
            </>
          ) : null}
          {granter ? (
            <Button size="sm" onClick={grantSelected}>
              {t('people.grant')}
            </Button>
          ) : null}
          <ToolbarSeparator />
          <IconButton
            icon="x"
            size="sm"
            label={t('common.clearSelection')}
            onClick={() => setSelected(new Map())}
          />
        </Toolbar>
      ) : null}

      {tagging ? (
        <TagDialog
          api={api}
          mode={tagging}
          userIds={[...selected.keys()]}
          tags={audiences.tags}
          maxBatchSize={config.maxBatchSize}
          onClose={() => setTagging(null)}
          onDone={(tagIds) => {
            if (tagging === 'remove') dropSelectionIfFiltered(tagIds)
            void loadList()
          }}
        />
      ) : null}
      {tagsEnabled ? (
        <ManageAudiencesDrawer
          api={api}
          open={managing}
          tags={audiences.tags}
          segments={audiences.segments}
          error={audiences.error}
          reload={audiences.reload}
          onClose={() => setManaging(false)}
          onChanged={(deletedTagId) => {
            if (deletedTagId) dropSelectionIfFiltered([deletedTagId])
            void loadList()
          }}
        />
      ) : null}
      {saving ? (
        <NameDialog
          title={t('people.segment.save')}
          description={t('people.segment.description')}
          label={t('people.segment.name')}
          onSave={async (name) => {
            const result = await api.createSegment({ name, status, search, tagIds: tagFilter })
            if (result.error) throw new Error(result.error.message)
            await audiences.reload()
            setSegmentId(result.data.id)
            toast({ tone: 'success', title: t('people.segment.saved', { name }) })
          }}
          onClose={() => setSaving(false)}
        />
      ) : null}
      {granting && granter ? (
        <GrantDialog earlyAccess={granter} load={granting} onClose={() => setGranting(null)} />
      ) : null}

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
