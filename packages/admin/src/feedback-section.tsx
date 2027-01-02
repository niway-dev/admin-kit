import type { ApiError, ApiResult } from '@admin-kit/core/client'
import type {
  FeedbackApi,
  FeedbackConfig,
  FeedbackStatus,
  ListedFeedback,
} from '@admin-kit/feedback/client'
import {
  Badge,
  Button,
  ButtonRow,
  Card,
  ConfirmDialog,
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
  Text,
  Textarea,
  TileRow,
  useAdminKit,
  useToast,
  type BadgeTone,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDate } from './format'
import { allows } from './helpers'

export type FeedbackSectionProps = {
  api: FeedbackApi
  config: FeedbackConfig
  /** Called with the number of unreviewed ideas whenever the counts load. */
  onPendingChange?: (pending: number) => void
}

const PAGE = 25
const ALL = 'all'

const STATUS_TONE: Record<FeedbackStatus, BadgeTone> = {
  open: 'neutral',
  planned: 'accent',
  in_progress: 'warning',
  shipped: 'positive',
  closed: 'neutral',
}

type Visibility = 'published' | 'private' | typeof ALL

export function FeedbackSection({
  api,
  config: initialConfig,
  onPendingChange,
}: FeedbackSectionProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()

  const [config, setConfig] = useState(initialConfig)
  const [status, setStatus] = useState<string>(ALL)
  const [category, setCategory] = useState<string>(ALL)
  const [visibility, setVisibility] = useState<Visibility>(ALL)
  const [offset, setOffset] = useState(0)
  const [list, setList] = useState<{ items: ListedFeedback[]; total: number } | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [detail, setDetail] = useState<ListedFeedback | null>(null)
  const [publishing, setPublishing] = useState<ListedFeedback | null>(null)
  const [unpublishing, setUnpublishing] = useState<ListedFeedback | null>(null)

  const notifyPending = useRef(onPendingChange)
  notifyPending.current = onPendingChange

  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const loadList = useCallback(async () => {
    const id = ++requestId.current
    const result = await api.list({
      limit: PAGE,
      offset,
      ...(status === ALL ? {} : { status: status as FeedbackStatus }),
      ...(category === ALL ? {} : { category }),
      ...(visibility === ALL ? {} : { visibility }),
    })
    if (id !== requestId.current) return
    if (result.error) return setError(result.error)
    setError(null)
    // A change can empty the page being shown: go back to the last one there is.
    const { total } = result.data
    if (offset > 0 && offset >= total) {
      setOffset(Math.max(0, Math.floor((total - 1) / PAGE) * PAGE))
      return
    }
    setList(result.data)
  }, [api, offset, status, category, visibility])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const loadConfig = useCallback(async () => {
    const result = await api.config()
    if (!result.data) return
    setConfig(result.data)
    notifyPending.current?.(result.data.counts.unreviewed)
  }, [api])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  /** The drawer shows the server's answer, even when the row leaves the filter. */
  function saved(item: ListedFeedback) {
    setDetail((current) => (current?.id === item.id ? item : current))
    void loadList()
    void loadConfig()
  }

  function filter(apply: () => void) {
    apply()
    setOffset(0)
  }

  async function changeStatus(item: ListedFeedback, next: FeedbackStatus) {
    const result: ApiResult<ListedFeedback> = await api.setStatus(item.id, next)
    if (result.error) {
      toast({ tone: 'error', title: result.error.message })
      return
    }
    toast({
      tone: 'success',
      title: t('feedback.toast.status', { status: t(`feedback.status.${next}`) }),
    })
    saved(result.data)
  }

  /** Throws so the dialog stays open and shows why. */
  async function unpublish(item: ListedFeedback) {
    const result = await api.unpublish(item.id)
    if (result.error) throw new Error(result.error.message)
    toast({ tone: 'info', title: t('feedback.toast.unpublished') })
    saved(result.data)
  }

  const { counts } = config
  const canPublish = allows(config, 'feedback.publish')
  const canSetStatus = allows(config, 'feedback.status')
  const filtered = status !== ALL || category !== ALL || visibility !== ALL
  const statusOptions = config.statuses.map((value) => ({
    value: value as string,
    label: t(`feedback.status.${value}`),
  }))
  const visibilityBadge = (item: ListedFeedback) => (
    <Badge tone={item.published ? 'accent' : 'neutral'}>
      {t(`feedback.visibility.${item.published ? 'published' : 'private'}`)}
    </Badge>
  )
  const votesLabel = (votes: number) =>
    votes === 1 ? t('feedback.votesOne') : t('feedback.votes', { count: votes })

  const unpublishDialog = (
    <ConfirmDialog
      open={unpublishing !== null}
      onOpenChange={(open) => !open && setUnpublishing(null)}
      title={t('feedback.confirm.unpublish.title')}
      description={t('feedback.confirm.unpublish.body')}
      confirmLabel={t('feedback.unpublish')}
      cancelLabel={t('common.cancel')}
      tone="danger"
      onConfirm={() => (unpublishing ? unpublish(unpublishing) : undefined)}
    />
  )
  const publishDialog = (
    <PublishDialog
      api={api}
      item={publishing}
      limits={config.limits}
      onClose={() => setPublishing(null)}
      onPublished={(item) => {
        toast({ tone: 'success', title: t('feedback.toast.published') })
        saved(item)
      }}
    />
  )

  return (
    <PanelContent>
      <SectionHeader
        title={t('feedback.title')}
        meta={t(counts.total === 1 ? 'feedback.metaOne' : 'feedback.meta', {
          total: counts.total,
          published: counts.published,
        })}
      />
      <Stack gap="lg">
        <TileRow>
          <StatTile
            label={t('feedback.stats.total')}
            value={counts.total}
            selected={!filtered}
            onClick={() =>
              filter(() => {
                setStatus(ALL)
                setCategory(ALL)
                setVisibility(ALL)
              })
            }
          />
          <StatTile
            label={t('feedback.stats.unreviewed')}
            value={counts.unreviewed}
            tone="warning"
            selected={visibility === 'private' && status === 'open'}
            onClick={() =>
              filter(() => {
                setStatus('open')
                setCategory(ALL)
                setVisibility('private')
              })
            }
          />
          <StatTile
            label={t('feedback.stats.published')}
            value={counts.published}
            selected={visibility === 'published' && status === ALL}
            onClick={() =>
              filter(() => {
                setStatus(ALL)
                setCategory(ALL)
                setVisibility('published')
              })
            }
          />
        </TileRow>

        <FilterBar>
          <FilterField width={180}>
            <Select
              size="sm"
              aria-label={t('feedback.filterByStatus')}
              value={status}
              options={[{ value: ALL, label: t('feedback.allStatuses') }, ...statusOptions]}
              onValueChange={(value) => filter(() => setStatus(value))}
            />
          </FilterField>
          {config.categories.length > 0 ? (
            <FilterField width={180}>
              <Select
                size="sm"
                aria-label={t('feedback.filterByCategory')}
                value={category}
                options={[
                  { value: ALL, label: t('feedback.allCategories') },
                  ...config.categories.map((value) => ({ value, label: value })),
                ]}
                onValueChange={(value) => filter(() => setCategory(value))}
              />
            </FilterField>
          ) : null}
          <FilterField width={200}>
            <Select
              size="sm"
              aria-label={t('feedback.filterByVisibility')}
              value={visibility}
              options={[
                { value: ALL, label: t('feedback.allVisibility') },
                { value: 'private', label: t('feedback.visibility.private') },
                { value: 'published', label: t('feedback.visibility.published') },
              ]}
              onValueChange={(value) => filter(() => setVisibility(value as Visibility))}
            />
          </FilterField>
        </FilterBar>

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
            aria-label={t('feedback.title')}
            empty={
              <EmptyState
                icon={filtered ? 'search-x' : 'inbox'}
                title={t(filtered ? 'feedback.noMatches.title' : 'feedback.emptyInbox.title')}
                description={t(filtered ? 'feedback.noMatches.body' : 'feedback.emptyInbox.body')}
              />
            }
          >
            {list.items.map((item) => (
              <EntityRow
                key={item.id}
                title={item.title}
                subtitle={item.submitter.email ?? item.submitter.id}
                badge={
                  <Badge tone={STATUS_TONE[item.status]} dot>
                    {t(`feedback.status.${item.status}`)}
                  </Badge>
                }
                meta={
                  <>
                    {visibilityBadge(item)}
                    <Text muted small>
                      {votesLabel(item.votes)}
                    </Text>
                  </>
                }
                onClick={() => setDetail(item)}
              />
            ))}
          </EntityList>
        )}

        {list && !error && list.total > PAGE ? (
          <TablePagination
            page={{ offset, limit: PAGE, total: list.total }}
            onPageChange={setOffset}
          />
        ) : null}
      </Stack>

      <Drawer
        open={detail !== null}
        onOpenChange={(open) => !open && setDetail(null)}
        title={detail?.title ?? ''}
        description={t('feedback.privateHint')}
      >
        {detail ? (
          <DrawerBody>
            <FieldRow label={t('feedback.private')}>
              <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {detail.body}
              </span>
            </FieldRow>
            <FieldRow label={t('feedback.field.from')}>
              {detail.submitter.email ?? detail.submitter.id}
            </FieldRow>
            <FieldRow label={t('feedback.field.received')}>
              {formatDate(detail.createdAt, locale)}
            </FieldRow>
            {detail.category ? (
              <FieldRow label={t('feedback.field.category')}>{detail.category}</FieldRow>
            ) : null}
            <FieldRow label={t('feedback.field.votes')}>{String(detail.votes)}</FieldRow>
            <FieldRow label={t('feedback.field.status')}>
              {canSetStatus ? (
                <Select
                  size="sm"
                  aria-label={t('feedback.statusOf', { title: detail.title })}
                  value={detail.status as string}
                  options={statusOptions}
                  onValueChange={(next) => {
                    if (next !== detail.status) void changeStatus(detail, next as FeedbackStatus)
                  }}
                />
              ) : (
                <Badge tone={STATUS_TONE[detail.status]} dot>
                  {t(`feedback.status.${detail.status}`)}
                </Badge>
              )}
            </FieldRow>
            <FieldRow label={t('feedback.publicWording')}>
              {visibilityBadge(detail)}
              {detail.publicTitle ? (
                <span
                  style={{ display: 'block', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                >
                  <strong>{detail.publicTitle}</strong>
                  {'\n'}
                  {detail.publicBody}
                </span>
              ) : null}
            </FieldRow>
            {canPublish ? (
              <ButtonRow>
                <Button variant="primary" onClick={() => setPublishing(detail)}>
                  {t(detail.published ? 'feedback.editPublic' : 'feedback.publish')}
                </Button>
                {detail.published ? (
                  <Button variant="ghost" onClick={() => setUnpublishing(detail)}>
                    {t('feedback.unpublish')}
                  </Button>
                ) : null}
              </ButtonRow>
            ) : null}
          </DrawerBody>
        ) : null}
        {/* Nested, so the drawer stays open behind them. */}
        {publishDialog}
        {unpublishDialog}
      </Drawer>
    </PanelContent>
  )
}

/** Two steps: write the public wording, then read it as visitors will before publishing. */
function PublishDialog({
  api,
  item,
  limits,
  onClose,
  onPublished,
}: {
  api: FeedbackApi
  item: ListedFeedback | null
  limits: FeedbackConfig['limits']
  onClose: () => void
  onPublished: (item: ListedFeedback) => void
}) {
  const { t } = useAdminKit()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const open = item !== null
  useEffect(() => {
    if (!item) return
    setTitle(item.publicTitle ?? item.title)
    setBody(item.publicBody ?? item.body)
    setPreview(false)
    setBusy(false)
    setError(undefined)
    // Only a newly opened item resets the draft.
  }, [item?.id])

  async function publish() {
    if (!item) return
    setBusy(true)
    setError(undefined)
    const result = await api.publish({ id: item.id, title, body })
    setBusy(false)
    if (result.error) return setError(result.error.message)
    onPublished(result.data)
    onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && !busy && onClose()}
      title={t(preview ? 'feedback.previewHeading' : 'feedback.publicWording')}
      description={t('feedback.publishHint')}
      footer={
        preview ? (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setPreview(false)}>
              {t('feedback.backToEdit')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void publish()}>
              {t('feedback.confirmPublish')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!title.trim() || !body.trim()) return setError(t('feedback.publishRequired'))
                setError(undefined)
                setPreview(true)
              }}
            >
              {t('feedback.preview')}
            </Button>
          </>
        )
      }
    >
      {preview ? (
        <Card>
          <div style={{ padding: 16 }}>
            <Stack gap="sm">
              <Text>
                <strong>{title.trim()}</strong>
              </Text>
              <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {body.trim()}
              </span>
              {error ? (
                <Text tone="danger" role="alert">
                  {error}
                </Text>
              ) : null}
            </Stack>
          </div>
        </Card>
      ) : (
        <Stack gap="md">
          <FormField label={t('feedback.publicTitle')}>
            <Input
              maxLength={limits.title}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </FormField>
          <FormField label={t('feedback.publicBody')} error={error}>
            <Textarea
              rows={6}
              maxLength={limits.body}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          </FormField>
        </Stack>
      )}
    </Dialog>
  )
}
