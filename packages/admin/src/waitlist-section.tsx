import type { ApiError, FieldDescriptor } from '@admin-kit/core/client'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Cluster,
  ConfirmDialog,
  Drawer,
  EmptyState,
  Grid,
  Heading,
  Input,
  Skeleton,
  Stack,
  StatTile,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Tabs,
  Text,
  VisuallyHidden,
  useAdminKit,
  useToast,
  type BadgeTone,
} from '@admin-kit/ui'
import type { WaitlistApi, WaitlistConfig, WaitlistStats } from '@admin-kit/waitlist/client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDate, formatField, type CellValue } from './format'

const PAGE_SIZE = 25

type Row = {
  id: string
  email: string
  status: string
  position: number
  source: string | null
  locale: string | null
  createdAt: string | Date
  decidedAt: string | Date | null
} & Record<string, unknown>

type Sort = { by: string; direction: 'asc' | 'desc' }

const STATUS_TONE: Record<string, BadgeTone> = {
  pending: 'warning',
  approved: 'accent',
  rejected: 'danger',
  completed: 'success',
}

/** What the confirm dialog is about to do. */
type Pending =
  | { kind: 'approve' | 'reject'; ids: string[] }
  | { kind: 'action'; actionId: string; label: string; ids: string[] }

export type WaitlistSectionProps = { api: WaitlistApi; config: WaitlistConfig }

export function WaitlistSection({ api: baseApi, config }: WaitlistSectionProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const api = baseApi as unknown as WaitlistApi<Row>

  const [status, setStatus] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('')
  const [language, setLanguage] = useState('')
  const [sort, setSort] = useState<Sort>({ by: 'position', direction: 'asc' })
  const [offset, setOffset] = useState(0)

  const [rows, setRows] = useState<Row[] | null>(null)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<WaitlistStats | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [detail, setDetail] = useState<Row | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)

  // Typing in the search box must not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const load = useCallback(async () => {
    const id = ++requestId.current
    const [list, counts] = await Promise.all([
      api.list({
        status: status === 'all' ? undefined : status,
        search: search || undefined,
        source: source.trim() || undefined,
        locale: language.trim() || undefined,
        sortBy: sort.by,
        sortDirection: sort.direction,
        limit: PAGE_SIZE,
        offset,
      } as Parameters<typeof api.list>[0]),
      api.stats(),
    ])
    if (id !== requestId.current) return
    if (list.error) {
      setError(list.error)
      return
    }
    setError(null)
    setRows(list.data.entries)
    setTotal(list.data.total)
    if (counts.data) setStats(counts.data)
  }, [api, status, search, source, language, sort, offset])

  useEffect(() => {
    void load()
  }, [load])

  const fields = config.fields
  const rowActions = config.actions
  const bulkActions = rowActions.filter((action) => action.bulk)

  const statusLabel = (value: string) => {
    const key = `status.${value}`
    return (STATUS_LABELS as readonly string[]).includes(key)
      ? t(key as (typeof STATUS_LABELS)[number])
      : value
  }

  function changeFilter(apply: () => void) {
    apply()
    setOffset(0)
    setSelected(new Set())
  }

  function toggleSort(by: string) {
    setSort((current) =>
      current.by === by
        ? { by, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { by, direction: 'asc' },
    )
    setOffset(0)
  }

  async function run(request: Pending) {
    try {
      if (request.kind === 'action') {
        const result = await api.runAction(request.actionId, request.ids)
        if (result.error) {
          toast('error', t('waitlist.toast.failed'), result.error.message)
          return
        }
        const failed = result.data.results.filter((item) => !item.ok)
        const ok = result.data.results.length - failed.length
        if (ok > 0) {
          toast('success', t('waitlist.toast.actionOk', { action: request.label, count: ok }))
        }
        if (failed.length > 0) {
          toast(
            'error',
            t('waitlist.toast.actionFailed', { action: request.label, count: failed.length }),
            failed[0]?.error,
          )
        }
      } else {
        const call = request.kind === 'approve' ? api.bulkApprove : api.bulkReject
        const result = await call(request.ids)
        if (result.error) {
          toast('error', t('waitlist.toast.failed'), result.error.message)
          return
        }
        const { updated, skipped, notFound } = result.data
        const key =
          request.kind === 'approve' ? 'waitlist.toast.approved' : 'waitlist.toast.rejected'
        if (updated.length > 0) toast('success', t(key, { count: updated.length }))
        if (skipped.length > 0)
          toast('info', t('waitlist.toast.skipped', { count: skipped.length }))
        if (notFound.length > 0)
          toast('error', t('waitlist.toast.missing', { count: notFound.length }))
      }
    } finally {
      setSelected(new Set())
      setDetail(null)
      await load()
    }
  }

  async function approveOne(id: string) {
    const result = await api.approve(id)
    if (result.error) toast('error', t('waitlist.toast.failed'), result.error.message)
    else toast('success', t('waitlist.toast.approved', { count: 1 }))
    await load()
  }

  const allSelected = rows !== null && rows.length > 0 && rows.every((row) => selected.has(row.id))
  const selectedRows = (rows ?? []).filter((row) => selected.has(row.id))
  const anyPending = selectedRows.some((row) => row.status === 'pending')

  const confirmCopy = useMemo(() => {
    if (!pending) return null
    const count = pending.ids.length
    if (pending.kind === 'action') {
      return {
        title: t('waitlist.confirm.action.title', { action: pending.label, count }),
        body: t('waitlist.confirm.action.body'),
      }
    }
    return {
      title: t(`waitlist.confirm.${pending.kind}.title`, { count }),
      body: t(`waitlist.confirm.${pending.kind}.body`),
    }
  }, [pending, t])

  const columns: Column[] = [
    { id: 'email', label: t('waitlist.col.email'), sortable: true },
    { id: 'status', label: t('waitlist.col.status'), sortable: true },
    { id: 'position', label: t('waitlist.col.position'), sortable: true },
    ...fields.map((field) => ({ id: field.name, label: field.label, sortable: true, field })),
    { id: 'source', label: t('waitlist.col.source'), sortable: true },
    { id: 'locale', label: t('waitlist.col.locale'), sortable: true },
    { id: 'createdAt', label: t('waitlist.col.createdAt'), sortable: true },
  ]

  const labels = { yes: t('common.yes'), no: t('common.no') }
  const dash = t('common.none')

  function cell(row: Row, column: Column) {
    switch (column.id) {
      case 'status':
        return <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>{statusLabel(row.status)}</Badge>
      case 'createdAt':
        return formatDate(row.createdAt, locale) ?? dash
      default: {
        const value = row[column.id] as CellValue
        if (column.field) return formatField(column.field, value, locale, labels) ?? dash
        return value === null || value === undefined || value === '' ? dash : String(value)
      }
    }
  }

  const rowButtons = (row: Row, size: 'sm' | 'md') => (
    <Cluster gap="xs">
      {row.status === 'pending' ? (
        <>
          <Button size={size} variant="primary" onClick={() => void approveOne(row.id)}>
            {t('waitlist.approve')}
          </Button>
          <Button
            size={size}
            variant="danger"
            onClick={() => setPending({ kind: 'reject', ids: [row.id] })}
          >
            {t('waitlist.reject')}
          </Button>
        </>
      ) : null}
      {rowActions.map((action) => (
        <Button
          key={action.id}
          size={size}
          onClick={() =>
            setPending({ kind: 'action', actionId: action.id, label: action.label, ids: [row.id] })
          }
        >
          {action.label}
        </Button>
      ))}
    </Cluster>
  )

  const statusTabs = [
    { value: 'all', label: `${t('status.all')}${stats ? ` · ${stats.total}` : ''}` },
    ...config.statuses.map((value) => ({
      value,
      label: `${statusLabel(value)}${stats ? ` · ${stats[value as keyof WaitlistStats] ?? 0}` : ''}`,
    })),
  ]

  return (
    <Stack gap="lg">
      <Grid>
        <StatTile label={t('waitlist.stats.total')} value={stats?.total ?? dash} />
        {config.statuses.map((value) => (
          <StatTile
            key={value}
            label={statusLabel(value)}
            value={stats ? (stats[value as keyof WaitlistStats] ?? 0) : dash}
          />
        ))}
      </Grid>

      <Card>
        <Stack gap="md">
          <Tabs
            value={status}
            onValueChange={(next) => changeFilter(() => setStatus(next))}
            items={statusTabs}
            aria-label={t('waitlist.col.status')}
          />

          <Grid>
            <Input
              type="search"
              aria-label={t('waitlist.search')}
              placeholder={t('waitlist.search')}
              value={searchInput}
              onChange={(event) => {
                setSearchInput(event.target.value)
                setSelected(new Set())
              }}
            />
            <Input
              aria-label={t('waitlist.filter.source')}
              placeholder={t('waitlist.filter.source')}
              value={source}
              onChange={(event) => changeFilter(() => setSource(event.target.value))}
            />
            <Input
              aria-label={t('waitlist.filter.locale')}
              placeholder={t('waitlist.filter.locale')}
              value={language}
              onChange={(event) => changeFilter(() => setLanguage(event.target.value))}
            />
          </Grid>

          {selected.size > 0 ? (
            <Cluster
              gap="sm"
              role="toolbar"
              aria-label={t('waitlist.selected', { count: selected.size })}
            >
              <Text small>{t('waitlist.selected', { count: selected.size })}</Text>
              {anyPending ? (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setPending({ kind: 'approve', ids: [...selected] })}
                  >
                    {t('waitlist.approve')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setPending({ kind: 'reject', ids: [...selected] })}
                  >
                    {t('waitlist.reject')}
                  </Button>
                </>
              ) : null}
              {bulkActions.map((action) => (
                <Button
                  key={action.id}
                  size="sm"
                  onClick={() =>
                    setPending({
                      kind: 'action',
                      actionId: action.id,
                      label: action.label,
                      ids: [...selected],
                    })
                  }
                >
                  {action.label}
                </Button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                {t('common.cancel')}
              </Button>
            </Cluster>
          ) : null}
        </Stack>

        {error ? (
          <EmptyState
            title={t('panel.error.title')}
            description={error.message}
            action={<Button onClick={() => void load()}>{t('common.retry')}</Button>}
          />
        ) : rows === null ? (
          <Stack gap="md" aria-busy="true" aria-label={t('common.loading')}>
            <Skeleton height={32} />
            <Skeleton height={32} />
            <Skeleton height={32} />
          </Stack>
        ) : rows.length === 0 ? (
          <EmptyState title={t('waitlist.empty.title')} description={t('waitlist.empty.body')} />
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>
                  <Checkbox
                    aria-label={t('waitlist.selectAll')}
                    checked={allSelected}
                    indeterminate={!allSelected && selectedRows.length > 0}
                    onCheckedChange={(checked) =>
                      setSelected(checked ? new Set(rows.map((row) => row.id)) : new Set())
                    }
                  />
                </TableHeaderCell>
                {columns.map((column) => (
                  <TableHeaderCell
                    key={column.id}
                    sort={sort.by === column.id ? sort.direction : 'none'}
                    onSort={() => toggleSort(column.id)}
                  >
                    {column.label}
                  </TableHeaderCell>
                ))}
                <TableHeaderCell>
                  <VisuallyHidden>{t('waitlist.col.actions')}</VisuallyHidden>
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} selected={selected.has(row.id)}>
                  <TableCell>
                    <Checkbox
                      aria-label={t('waitlist.selectRow', { email: row.email })}
                      checked={selected.has(row.id)}
                      onCheckedChange={(checked) =>
                        setSelected((current) => {
                          const next = new Set(current)
                          if (checked) next.add(row.id)
                          else next.delete(row.id)
                          return next
                        })
                      }
                    />
                  </TableCell>
                  {columns.map((column) => (
                    <TableCell key={column.id}>{cell(row, column)}</TableCell>
                  ))}
                  <TableCell>
                    <Cluster gap="xs">
                      <Button size="sm" variant="ghost" onClick={() => setDetail(row)}>
                        {t('waitlist.details')}
                      </Button>
                      {rowButtons(row, 'sm')}
                    </Cluster>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {rows && rows.length > 0 ? (
          <Cluster gap="md" justify="between">
            <Text small muted>
              {t('waitlist.page', {
                from: offset + 1,
                to: Math.min(offset + PAGE_SIZE, total),
                total,
              })}
            </Text>
            <Cluster gap="sm">
              <Button
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                {t('waitlist.previous')}
              </Button>
              <Button
                size="sm"
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {t('waitlist.next')}
              </Button>
            </Cluster>
          </Cluster>
        ) : null}
      </Card>

      <Drawer
        open={detail !== null}
        onOpenChange={(open) => !open && setDetail(null)}
        title={detail?.email ?? ''}
        description={detail ? statusLabel(detail.status) : undefined}
        footer={detail ? rowButtons(detail, 'md') : null}
      >
        {detail ? (
          <Stack gap="sm">
            {[...columns.filter((column) => column.id !== 'email'), decidedColumn(t)].map(
              (column) => (
                <Stack key={column.id} gap="xs">
                  <Text small muted>
                    {column.label}
                  </Text>
                  <Heading level={3}>
                    {column.id === 'decidedAt'
                      ? (formatDate(detail.decidedAt, locale) ?? dash)
                      : cell(detail, column)}
                  </Heading>
                </Stack>
              ),
            )}
          </Stack>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={confirmCopy?.title ?? ''}
        description={confirmCopy?.body}
        tone={pending?.kind === 'reject' ? 'danger' : 'default'}
        confirmLabel={
          pending?.kind === 'approve'
            ? t('waitlist.approve')
            : pending?.kind === 'reject'
              ? t('waitlist.reject')
              : pending?.kind === 'action'
                ? pending.label
                : ''
        }
        cancelLabel={t('common.cancel')}
        onConfirm={() => (pending ? run(pending) : undefined)}
      />
    </Stack>
  )
}

type Column = { id: string; label: string; sortable: boolean; field?: FieldDescriptor }

const decidedColumn = (t: ReturnType<typeof useAdminKit>['t']): Column => ({
  id: 'decidedAt',
  label: t('waitlist.col.decidedAt'),
  sortable: false,
})

const STATUS_LABELS = [
  'status.pending',
  'status.approved',
  'status.rejected',
  'status.completed',
] as const
