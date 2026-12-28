import type { ApiError } from '@admin-kit/core/client'
import type {
  EarlyAccessApi,
  EarlyAccessConfig,
  EarlyAccessStats,
} from '@admin-kit/early-access/client'
import {
  Badge,
  Button,
  ButtonRow,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Drawer,
  DrawerBody,
  EmptyState,
  FieldRow,
  FilterBar,
  FilterField,
  FormField,
  FormStack,
  FilterSpacer,
  IconButton,
  Input,
  PanelContent,
  RowActions,
  SectionHeader,
  Select,
  SelectCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TableSkeleton,
  Tabs,
  TileRow,
  Toolbar,
  ToolbarCount,
  ToolbarSeparator,
  Truncate,
  UserCell,
  VisuallyHidden,
  useAdminKit,
  useToast,
  type IconSource,
} from '@admin-kit/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDate, formatField, formatShortDate, type CellValue } from './format'
import {
  STATUS_TONE,
  actionIcon,
  inBatches,
  mergeDecisions,
  mergeResults,
  sortState,
} from './helpers'

/** One request page; the backend caps `limit` at 200. */
const PAGE = 200
/** The section loads every request, so a runaway list stops here (5,000 rows). */
const MAX_PAGES = 25
const ALL = 'all'
const STATUSES = ['pending', 'approved', 'rejected', 'revoked'] as const
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

type Row = {
  id: string
  userId: string
  feature: string
  status: string
  note: string | null
  createdAt: string | Date
  decidedAt: string | Date | null
  user: { id: string; email: string; name: string | null } | null
  lastHookName?: string | null
  lastHookStatus?: string | null
  lastHookError?: string | null
} & Record<string, unknown>

type Sort = {
  by: 'name' | 'feature' | 'status' | 'createdAt' | 'decidedAt'
  direction: 'asc' | 'desc'
}

type Pending =
  | { kind: 'approve' | 'reject' | 'revoke'; rows: Row[] }
  | { kind: 'action'; actionId: string; label: string; rows: Row[] }

const NEEDS: Record<'approve' | 'reject' | 'revoke', string> = {
  approve: 'pending',
  reject: 'pending',
  revoke: 'approved',
}

const TOAST_ONE = {
  approve: 'earlyAccess.toast.approvedOne',
  reject: 'earlyAccess.toast.rejectedOne',
  revoke: 'earlyAccess.toast.revokedOne',
} as const
const TOAST_MANY = {
  approve: 'earlyAccess.toast.approved',
  reject: 'earlyAccess.toast.rejected',
  revoke: 'earlyAccess.toast.revoked',
} as const

const nameOf = (row: Row) => row.user?.name || row.user?.email || row.userId
const emailOf = (row: Row) => row.user?.email ?? '—'

export type EarlyAccessSectionProps = {
  api: EarlyAccessApi
  config: EarlyAccessConfig
  /** Moves the bulk toolbar over the content, e.g. 116 beside a 232px sidebar. */
  toolbarOffset?: number
  /** Called with the number of pending requests whenever the counts load. */
  onPendingChange?: (pending: number) => void
}

export function EarlyAccessSection({
  api: baseApi,
  config,
  toolbarOffset,
  onPendingChange,
}: EarlyAccessSectionProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const api = baseApi as unknown as EarlyAccessApi<Row>

  const [feature, setFeature] = useState(ALL)
  const [status, setStatus] = useState(ALL)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>({ by: 'createdAt', direction: 'desc' })

  const [rows, setRows] = useState<Row[] | null>(null)
  const [stats, setStats] = useState<EarlyAccessStats | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [selected, setSelected] = useState<Map<string, Row>>(new Map())
  const [detailId, setDetailId] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [grant, setGrant] = useState<{
    who: string
    feature: string
    error?: string
    busy: boolean
  } | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim().toLowerCase()), 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const notifyPending = useRef(onPendingChange)
  notifyPending.current = onPendingChange

  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const load = useCallback(async () => {
    const id = ++requestId.current
    const all: Row[] = []
    const counts = api.stats()
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await api.list({ limit: PAGE, offset: page * PAGE })
      if (id !== requestId.current) return
      if (result.error) {
        setError(result.error)
        return
      }
      all.push(...result.data.entries)
      if (all.length >= result.data.total || result.data.entries.length === 0) break
    }
    const summary = await counts
    if (id !== requestId.current) return
    setError(null)
    setRows(all)
    if (summary.data) {
      setStats(summary.data)
      notifyPending.current?.(summary.data.pending ?? 0)
    }
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  const rowActions = config.actions
  const bulkActions = rowActions.filter((action) => action.bulk)
  const dash = t('common.none')
  const labels = { yes: t('common.yes'), no: t('common.no') }

  const statusLabel = (value: string) => t(`status.${value as (typeof STATUSES)[number]}`)

  const all = rows ?? []

  const cards = useMemo(
    () => [
      {
        key: ALL,
        title: t('earlyAccess.allFeatures'),
        subtitle: t('earlyAccess.allSub', {
          requests: all.length,
          pending: all.filter((row) => row.status === 'pending').length,
        }),
      },
      ...config.features.map((key) => ({
        key,
        title: key,
        mono: true,
        subtitle: t('earlyAccess.featureSub', {
          pending: all.filter((row) => row.feature === key && row.status === 'pending').length,
          approved: all.filter((row) => row.feature === key && row.status === 'approved').length,
        }),
      })),
    ],
    [all, config.features, t],
  )

  const inFeature = all.filter((row) => feature === ALL || row.feature === feature)
  const tabs = [ALL, ...STATUSES].map((value) => ({
    value,
    label: value === ALL ? t('status.all') : statusLabel(value),
    count: inFeature.filter((row) => value === ALL || row.status === value).length,
  }))

  const visible = useMemo(() => {
    const filtered = inFeature.filter(
      (row) =>
        (status === ALL || row.status === status) &&
        (!search || `${nameOf(row)} ${emailOf(row)} ${row.userId}`.toLowerCase().includes(search)),
    )
    const dir = sort.direction === 'asc' ? 1 : -1
    const key = (row: Row): string | number | null => {
      switch (sort.by) {
        case 'name':
          return nameOf(row).toLowerCase()
        case 'createdAt':
        case 'decidedAt': {
          const value = row[sort.by]
          return value ? new Date(value as string | Date).getTime() : null
        }
        default:
          return row[sort.by] as string
      }
    }
    return filtered.toSorted((a, b) => {
      const x = key(a)
      const y = key(b)
      if (x === null && y === null) return 0
      if (x === null) return 1
      if (y === null) return -1
      return (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)) * dir
    })
  }, [inFeature, status, search, sort])

  const detail = detailId ? (all.find((row) => row.id === detailId) ?? null) : null
  const allSelected = visible.length > 0 && visible.every((row) => selected.has(row.id))
  const someSelected = !allSelected && visible.some((row) => selected.has(row.id))

  function toggleSort(by: Sort['by']) {
    setSort((current) =>
      current.by === by
        ? { by, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { by, direction: 'asc' },
    )
  }

  async function run(request: Pending) {
    const ids = request.rows.map((row) => row.id)
    try {
      if (request.kind === 'action') {
        const { actionId } = request
        const result = await inBatches(
          ids,
          config.maxBatchSize,
          (part) => api.runAction(actionId, part),
          mergeResults,
        )
        if (result.error) {
          toast({
            tone: 'error',
            title: t('common.requestFailed'),
            description: result.error.message,
          })
        }
        if (!result.data) return
        const failed = result.data.results.filter((item) => !item.ok)
        const ok = result.data.results.length - failed.length
        if (ok > 0) {
          toast({
            tone: 'success',
            title: t('earlyAccess.toast.actionOk', { action: request.label, count: ok }),
          })
        }
        if (failed.length > 0) {
          toast({
            tone: 'error',
            title: t('earlyAccess.toast.actionFailed', {
              action: request.label,
              count: failed.length,
            }),
            description: failed[0]?.error,
          })
        }
        return
      }
      const kind = request.kind
      const call =
        kind === 'approve' ? api.bulkApprove : kind === 'reject' ? api.bulkReject : api.bulkRevoke
      const result = await inBatches(ids, config.maxBatchSize, call, mergeDecisions)
      if (result.error) {
        toast({
          tone: 'error',
          title: t('common.requestFailed'),
          description: result.error.message,
        })
      }
      if (!result.data) return
      const { updated, skipped, notFound } = result.data
      if (updated.length > 0) {
        const single = ids.length === 1 ? request.rows[0] : undefined
        toast({
          tone: kind === 'approve' ? 'success' : 'info',
          title: single
            ? t(TOAST_ONE[kind], { name: nameOf(single) })
            : t(TOAST_MANY[kind], { count: updated.length }),
        })
      }
      warnHookFailures(result.data.hookFailures)
      if (skipped.length > 0) {
        toast({
          tone: 'warning',
          title: t(kind === 'revoke' ? 'common.skippedNotApproved' : 'common.skippedNotPending', {
            count: skipped.length,
          }),
        })
      }
      if (notFound.length > 0) {
        toast({ tone: 'error', title: t('common.notFound', { count: notFound.length }) })
      }
    } finally {
      setSelected(new Map())
      setDetailId(null)
      await load()
    }
  }

  /** The transition was saved, but its hook failed: say so, so the operator can retry. */
  function warnHookFailures(failures: { hook: string; error: string }[] | undefined) {
    if (!failures || failures.length === 0) return
    const [first] = failures
    if (failures.length === 1 && first) {
      toast({
        tone: 'warning',
        title: t('common.hookFailedOne', { hook: first.hook }),
        description: first.error,
      })
    } else {
      toast({
        tone: 'warning',
        title: t('common.hookFailedMany', { count: failures.length }),
        description: first?.error,
      })
    }
  }

  async function approveOne(row: Row) {
    const result = await api.approve(row.id)
    if (result.error) {
      toast({ tone: 'error', title: t('common.requestFailed'), description: result.error.message })
    } else {
      toast({ tone: 'success', title: t('earlyAccess.toast.approvedOne', { name: nameOf(row) }) })
      const { hookError } = result.data
      if (hookError) warnHookFailures([{ hook: 'onApprove', error: hookError }])
    }
    await load()
  }

  async function retryHook(row: Row) {
    const result = await api.retryHook([row.id])
    if (result.error) {
      toast({ tone: 'error', title: t('common.requestFailed'), description: result.error.message })
    } else {
      const [item] = result.data.results
      const hook = item?.hook ?? row.lastHookName ?? ''
      if (item?.ok) toast({ tone: 'success', title: t('common.hookRetried', { hook }) })
      else {
        toast({
          tone: 'error',
          title: t('common.hookRetryFailed', { hook }),
          description: item?.error,
        })
      }
    }
    await load()
  }

  function openGrant() {
    setGrant({
      who: '',
      feature: feature === ALL ? (config.features[0] ?? '') : feature,
      busy: false,
    })
  }

  async function submitGrant() {
    if (!grant) return
    const who = grant.who.trim()
    if (!who) return setGrant({ ...grant, error: t('earlyAccess.grant.errorEmpty') })
    const isEmail = who.includes('@')
    if (isEmail ? !EMAIL.test(who) : /\s/.test(who)) {
      return setGrant({ ...grant, error: t('earlyAccess.grant.errorInvalid') })
    }
    setGrant({ ...grant, error: undefined, busy: true })
    const result = await api.grant(
      isEmail ? { feature: grant.feature, email: who } : { feature: grant.feature, userId: who },
    )
    if (result.error) {
      setGrant({ ...grant, busy: false, error: result.error.message })
      return
    }
    setGrant(null)
    toast({
      tone: result.data.changed ? 'success' : 'info',
      title: t(result.data.changed ? 'earlyAccess.grant.done' : 'earlyAccess.grant.unchanged', {
        who,
      }),
    })
    const { hookError } = result.data
    if (hookError) warnHookFailures([{ hook: 'onApprove', error: hookError }])
    await load()
  }

  const copy = useMemo(() => {
    if (!pending) return null
    const n = pending.rows.length
    const first = pending.rows[0]
    const name = first ? nameOf(first) : ''
    if (pending.kind === 'action') {
      const label = pending.label
      return n === 1
        ? {
            title: t('earlyAccess.confirm.action.title', { action: label }),
            body: t('earlyAccess.confirm.action.body', { action: label, name }),
            icon: actionIcon(pending.actionId),
            tone: 'default' as const,
            label,
          }
        : {
            title: t(
              n === 1
                ? 'earlyAccess.confirm.bulk.action.titleOne'
                : 'earlyAccess.confirm.bulk.action.title',
              { action: label, count: n },
            ),
            body: t('earlyAccess.confirm.bulk.action.body'),
            icon: actionIcon(pending.actionId),
            tone: 'accent' as const,
            label,
          }
    }
    const kind = pending.kind
    const verb = t(`earlyAccess.${kind}`)
    const icon: IconSource = kind === 'approve' ? 'check' : kind === 'revoke' ? 'ban' : 'x'
    const tone = kind === 'approve' ? ('accent' as const) : ('danger' as const)
    if (n === 1 && first && kind !== 'approve') {
      return {
        title: t(`earlyAccess.confirm.${kind}.title`),
        body: t(`earlyAccess.confirm.${kind}.body`, { name, feature: first.feature }),
        icon,
        tone,
        label: verb,
      }
    }
    const ok = pending.rows.filter((row) => row.status === NEEDS[kind]).length
    const skipped = n - ok
    return {
      title: t(
        n === 1
          ? `earlyAccess.confirm.bulk.${kind}.titleOne`
          : `earlyAccess.confirm.bulk.${kind}.title`,
        { count: n },
      ),
      body:
        skipped > 0
          ? t(`earlyAccess.confirm.bulk.${kind}.partial`, { ok, skipped })
          : t(`earlyAccess.confirm.bulk.${kind}.body`),
      icon,
      tone,
      label: verb,
    }
  }, [pending, t])

  const meta =
    stats === null
      ? undefined
      : t(config.features.length === 1 ? 'earlyAccess.metaOne' : 'earlyAccess.meta', {
          features: config.features.length,
          people: stats.approved ?? 0,
        })

  const header = (label: string, by: Sort['by']) => (
    <TableHeaderCell
      sort={sortState({ by: sort.by, direction: sort.direction }, by)}
      onSort={() => toggleSort(by)}
    >
      {label}
    </TableHeaderCell>
  )

  const rowButtons = (row: Row) => (
    <>
      {row.status === 'pending' ? (
        <>
          <IconButton
            icon="check"
            label={t('earlyAccess.approve')}
            size="sm"
            onClick={() => void approveOne(row)}
          />
          <IconButton
            icon="x"
            label={t('earlyAccess.reject')}
            size="sm"
            onClick={() => setPending({ kind: 'reject', rows: [row] })}
          />
        </>
      ) : null}
      {row.status === 'approved' ? (
        <IconButton
          icon="ban"
          label={t('earlyAccess.revoke')}
          size="sm"
          onClick={() => setPending({ kind: 'revoke', rows: [row] })}
        />
      ) : null}
      {rowActions.map((action) => (
        <IconButton
          key={action.id}
          icon={actionIcon(action.id)}
          label={action.label}
          size="sm"
          onClick={() =>
            setPending({ kind: 'action', actionId: action.id, label: action.label, rows: [row] })
          }
        />
      ))}
    </>
  )

  return (
    <PanelContent>
      <SectionHeader
        title={t('earlyAccess.title')}
        meta={meta}
        actions={
          <Button variant="primary" iconLeft="key-round" onClick={openGrant}>
            {t('earlyAccess.grant')}
          </Button>
        }
      />

      {error ? (
        <Card>
          <EmptyState
            icon="cloud-off"
            title={t('panel.sectionError.title')}
            description={error.message}
            action={<Button onClick={() => void load()}>{t('common.retry')}</Button>}
          />
        </Card>
      ) : (
        <>
          <TileRow wide role="group" aria-label={t('earlyAccess.features')}>
            {cards.map((card) => (
              <SelectCard
                key={card.key}
                title={card.title}
                subtitle={card.subtitle}
                mono={'mono' in card}
                selected={feature === card.key}
                onClick={() => {
                  setFeature(card.key)
                  setSelected(new Map())
                }}
              />
            ))}
          </TileRow>

          <FilterBar>
            <Tabs
              value={status}
              onValueChange={(value) => {
                setStatus(value)
                setSelected(new Map())
              }}
              items={tabs}
              aria-label={t('earlyAccess.col.status')}
            />
            <FilterSpacer />
            <FilterField width={260}>
              <Input
                size="sm"
                type="search"
                iconLeft="search"
                aria-label={t('earlyAccess.search')}
                placeholder={t('earlyAccess.search')}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
            </FilterField>
          </FilterBar>

          {rows === null ? (
            <TableSkeleton label={t('common.loading')} />
          ) : (
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>
                    <Checkbox
                      aria-label={t('earlyAccess.selectAll')}
                      checked={allSelected}
                      indeterminate={someSelected}
                      onCheckedChange={(checked) =>
                        setSelected((current) => {
                          const next = new Map(current)
                          for (const row of visible) {
                            if (checked) next.set(row.id, row)
                            else next.delete(row.id)
                          }
                          return next
                        })
                      }
                    />
                  </TableHeaderCell>
                  {header(t('earlyAccess.col.user'), 'name')}
                  {header(t('earlyAccess.col.feature'), 'feature')}
                  {header(t('earlyAccess.col.status'), 'status')}
                  <TableHeaderCell>{t('earlyAccess.col.note')}</TableHeaderCell>
                  {header(t('earlyAccess.col.requested'), 'createdAt')}
                  {header(t('earlyAccess.col.decided'), 'decidedAt')}
                  <TableHeaderCell>
                    <VisuallyHidden>{t('earlyAccess.col.actions')}</VisuallyHidden>
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visible.map((row) => (
                  <TableRow
                    key={row.id}
                    interactive
                    selected={selected.has(row.id)}
                    tabIndex={0}
                    onClick={() => setDetailId(row.id)}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && event.key === 'Enter') {
                        setDetailId(row.id)
                      }
                    }}
                  >
                    <TableCell tall onClick={(event) => event.stopPropagation()}>
                      <Checkbox
                        aria-label={t('earlyAccess.selectRow', { name: nameOf(row) })}
                        checked={selected.has(row.id)}
                        onCheckedChange={(checked) =>
                          setSelected((current) => {
                            const next = new Map(current)
                            if (checked) next.set(row.id, row)
                            else next.delete(row.id)
                            return next
                          })
                        }
                      />
                    </TableCell>
                    <TableCell tall>
                      <UserCell name={nameOf(row)} email={emailOf(row)} />
                    </TableCell>
                    <TableCell tall mono>
                      {row.feature}
                    </TableCell>
                    <TableCell tall>
                      <Badge dot tone={STATUS_TONE[row.status] ?? 'neutral'}>
                        {statusLabel(row.status)}
                      </Badge>
                      {row.lastHookStatus === 'failed' ? (
                        <>
                          {' '}
                          <Badge tone="danger" icon="triangle-alert">
                            {t('common.hookFailed')}
                          </Badge>
                        </>
                      ) : null}
                    </TableCell>
                    <TableCell tall muted>
                      {row.note ? (
                        <Truncate maxWidth={260} title={row.note}>
                          {row.note}
                        </Truncate>
                      ) : (
                        dash
                      )}
                    </TableCell>
                    <TableCell tall muted>
                      {formatShortDate(row.createdAt, locale) ?? dash}
                    </TableCell>
                    <TableCell tall muted>
                      {formatShortDate(row.decidedAt, locale) ?? dash}
                    </TableCell>
                    <TableCell tall onClick={(event) => event.stopPropagation()}>
                      <RowActions>{rowButtons(row)}</RowActions>
                    </TableCell>
                  </TableRow>
                ))}
                {visible.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <EmptyState
                        compact
                        icon="inbox"
                        title={t('earlyAccess.empty.title')}
                        description={t('earlyAccess.empty.body')}
                      />
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          )}
        </>
      )}

      {selected.size > 0 ? (
        <Toolbar label={t('common.bulkActions')} offset={toolbarOffset}>
          <ToolbarCount count={selected.size} label={t('common.selected')} />
          <Button
            variant="primary"
            size="sm"
            iconLeft="check"
            onClick={() => setPending({ kind: 'approve', rows: [...selected.values()] })}
          >
            {t('earlyAccess.approve')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft="x"
            onClick={() => setPending({ kind: 'reject', rows: [...selected.values()] })}
          >
            {t('earlyAccess.reject')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft="ban"
            onClick={() => setPending({ kind: 'revoke', rows: [...selected.values()] })}
          >
            {t('earlyAccess.revoke')}
          </Button>
          {bulkActions.map((action) => (
            <Button
              key={action.id}
              variant="secondary"
              size="sm"
              iconLeft={actionIcon(action.id)}
              onClick={() =>
                setPending({
                  kind: 'action',
                  actionId: action.id,
                  label: action.label,
                  rows: [...selected.values()],
                })
              }
            >
              {action.label}
            </Button>
          ))}
          <ToolbarSeparator />
          <IconButton
            icon="x"
            size="sm"
            label={t('common.clearSelection')}
            onClick={() => setSelected(new Map())}
          />
        </Toolbar>
      ) : null}

      <Drawer
        open={detail !== null}
        onOpenChange={(open) => !open && setDetailId(null)}
        title={detail ? nameOf(detail) : ''}
        description={
          detail
            ? t('earlyAccess.drawer.sub', {
                feature: detail.feature,
                date: formatShortDate(detail.createdAt, locale) ?? dash,
              })
            : undefined
        }
        closeLabel={t('common.close')}
        width={440}
      >
        {detail ? (
          <DrawerBody>
            <div>
              <Badge dot tone={STATUS_TONE[detail.status] ?? 'neutral'}>
                {statusLabel(detail.status)}
              </Badge>
            </div>
            <div>
              <FieldRow mono label={t('earlyAccess.field.email')}>
                {emailOf(detail)}
              </FieldRow>
              <FieldRow mono label={t('earlyAccess.field.userId')}>
                {detail.userId}
              </FieldRow>
              <FieldRow mono label={t('earlyAccess.field.feature')}>
                {detail.feature}
              </FieldRow>
              <FieldRow label={t('earlyAccess.field.note')}>{detail.note ?? dash}</FieldRow>
              {config.fields.map((field) => (
                <FieldRow key={field.name} mono={field.type === 'number'} label={field.label}>
                  {formatField(field, detail[field.name] as CellValue, locale, labels) ?? dash}
                </FieldRow>
              ))}
              <FieldRow label={t('earlyAccess.field.requested')}>
                {formatDate(detail.createdAt, locale) ?? dash}
              </FieldRow>
              <FieldRow label={t('earlyAccess.field.decided')}>
                {formatDate(detail.decidedAt, locale) ?? dash}
              </FieldRow>
              {detail.lastHookName ? (
                <FieldRow label={t('common.lastHook')}>
                  {detail.lastHookStatus === 'failed'
                    ? `${detail.lastHookName}: ${detail.lastHookError ?? t('common.hookFailed')}`
                    : detail.lastHookName}
                </FieldRow>
              ) : null}
            </div>
            <ButtonRow>
              {detail.status === 'pending' ? (
                <>
                  <Button
                    variant="primary"
                    iconLeft="check"
                    onClick={() => void approveOne(detail)}
                  >
                    {t('earlyAccess.approve')}
                  </Button>
                  <Button
                    variant="secondary"
                    iconLeft="x"
                    onClick={() => setPending({ kind: 'reject', rows: [detail] })}
                  >
                    {t('earlyAccess.reject')}
                  </Button>
                </>
              ) : null}
              {detail.status === 'approved' ? (
                <Button
                  variant="secondary"
                  iconLeft="ban"
                  onClick={() => setPending({ kind: 'revoke', rows: [detail] })}
                >
                  {t('earlyAccess.revokeAccess')}
                </Button>
              ) : null}
              {detail.lastHookStatus === 'failed' ? (
                <Button
                  variant="secondary"
                  iconLeft="refresh-cw"
                  onClick={() => void retryHook(detail)}
                >
                  {t('common.retryHook')}
                </Button>
              ) : null}
              {rowActions.map((action) => (
                <Button
                  key={action.id}
                  variant="ghost"
                  iconLeft={actionIcon(action.id)}
                  onClick={() =>
                    setPending({
                      kind: 'action',
                      actionId: action.id,
                      label: action.label,
                      rows: [detail],
                    })
                  }
                >
                  {action.label}
                </Button>
              ))}
            </ButtonRow>
          </DrawerBody>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={copy?.title ?? ''}
        description={copy?.body}
        icon={copy?.icon}
        tone={copy?.tone ?? 'default'}
        confirmLabel={copy?.label ?? ''}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        onConfirm={() => (pending ? run(pending) : undefined)}
      />

      <Dialog
        open={grant !== null}
        onOpenChange={(open) => !open && !grant?.busy && setGrant(null)}
        title={t('earlyAccess.grant.title')}
        description={t('earlyAccess.grant.body')}
        icon="key-round"
        tone="accent"
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" disabled={grant?.busy} onClick={() => setGrant(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form="admin-kit-grant" loading={grant?.busy}>
              {t('earlyAccess.grant.title')}
            </Button>
          </>
        }
      >
        {grant ? (
          <FormStack
            id="admin-kit-grant"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void submitGrant()
            }}
          >
            <Input
              label={t('earlyAccess.grant.who')}
              placeholder={t('earlyAccess.grant.whoPlaceholder')}
              value={grant.who}
              error={grant.error}
              autoFocus
              onChange={(event) =>
                setGrant({ ...grant, who: event.target.value, error: undefined })
              }
            />
            <FormField label={t('earlyAccess.grant.feature')}>
              <Select
                aria-label={t('earlyAccess.grant.feature')}
                value={grant.feature}
                options={config.features.map((key) => ({ value: key, label: key }))}
                onValueChange={(value) => setGrant({ ...grant, feature: value })}
              />
            </FormField>
          </FormStack>
        ) : null}
      </Dialog>
    </PanelContent>
  )
}
