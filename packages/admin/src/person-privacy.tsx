import type {
  AccountPrivacy,
  DeletionOutcome,
  PendingDeletion,
  PeopleApi,
  PreparedExport,
  ReviewRecord,
} from '@admin-kit/people/client'
import {
  ActionBanner,
  Button,
  ButtonRow,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  Stack,
  TableSkeleton,
  Text,
  useAdminKit,
  useToast,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { downloadText } from './helpers'

/** A dropped connection rejects instead of answering with an error. */
const settle = <T,>(call: Promise<T>) => call.catch(() => null)

/** Whether the component is still on screen, for an answer that arrives late. */
function useMounted() {
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return mounted
}

/** The records to look at by hand, named by kind and id. */
function useRecordNames() {
  const { t } = useAdminKit()
  return (records: readonly ReviewRecord[]) =>
    records
      .map(({ module, id }) =>
        t(
          module === 'waitlist' || module === 'people'
            ? `people.privacy.review.record.${module}`
            : 'people.privacy.review.record.other',
          { id },
        ),
      )
      .join('; ')
}

type PersonPrivacyProps = {
  api: PeopleApi
  userId: string
  name: string
  email: string
  /** A deletion attempt ran: the list and the counts are stale. */
  onChanged: () => void
  /** `keepOpen`: there are records to review, so the drawer stays. */
  onDeleted: (userId: string, keepOpen?: boolean) => void
}

/**
 * Export and deletion of one account. Another `userId` starts over, so no file,
 * dialog or late answer of one account lands on the next.
 */
export function PersonPrivacy(props: PersonPrivacyProps) {
  return <PrivacyOfOnePerson key={props.userId} {...props} />
}

function PrivacyOfOnePerson({
  api,
  userId,
  name,
  email,
  onChanged,
  onDeleted,
}: PersonPrivacyProps) {
  const { t } = useAdminKit()
  const toast = useToast()
  const mounted = useMounted()
  const recordNames = useRecordNames()
  const [attempt, setAttempt] = useState(0)
  const [plan, setPlan] = useState<AccountPrivacy | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const requestFailed = t('common.requestFailed')
  const reload = () => setAttempt((value) => value + 1)

  useEffect(() => {
    // Only the latest request may write.
    let current = true
    setFailed(null)
    void settle(api.account(userId)).then((result) => {
      if (!current) return
      if (!result || result.error) {
        setPlan(null)
        setFailed(result?.error?.message || requestFailed)
        return
      }
      setPlan(result.data)
    })
    return () => {
      current = false
    }
  }, [api, userId, attempt, requestFailed])

  // --- export ---

  const [prepared, setPrepared] = useState<PreparedExport | null>(null)
  const [busy, setBusy] = useState<'prepare' | 'download' | 'retry' | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)

  async function prepare() {
    setBusy('prepare')
    setExportError(null)
    setPrepared(null)
    const result = await settle(api.exportAccount(userId))
    if (!mounted.current) return
    setBusy(null)
    if (!result || result.error) {
      return setExportError(result?.error?.message || requestFailed)
    }
    setPrepared(result.data)
  }

  async function download(token: string) {
    setBusy('download')
    setExportError(null)
    const result = await settle(api.downloadExport(token))
    // Closed or on someone else by now: the file is not saved.
    if (!mounted.current) return
    setBusy(null)
    if (!result || result.error) {
      if (result?.error?.code === 'DOWNLOAD_EXPIRED') setPrepared(null)
      return setExportError(result?.error?.message || requestFailed)
    }
    downloadText(`account-${userId}.json`, JSON.stringify(result.data, null, 2), 'application/json')
  }

  // --- deletion ---

  const [reviewing, setReviewing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const [outcome, setOutcome] = useState<DeletionOutcome | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  /** Throws when the server refused; returns once the attempt ran. */
  async function remove() {
    setDeleteError(null)
    const result = await settle(api.deleteAccount(userId, email))
    if (!result || result.error) {
      if (mounted.current) reload()
      onChanged()
      throw new Error(result?.error?.message || requestFailed)
    }
    if (result.data.status === 'completed') {
      // Records left to review stay on screen until the admin has read them.
      if (result.data.review.length > 0 && mounted.current) {
        setOutcome(result.data)
        return onDeleted(userId, true)
      }
      toast({ tone: 'success', title: t('people.privacy.deleted', { name }) })
      return onDeleted(userId)
    }
    onChanged()
    if (!mounted.current) return
    setOutcome(result.data)
    reload()
  }

  async function confirm() {
    if (typed.trim().toLowerCase() !== email.trim().toLowerCase()) {
      throw new Error(t('people.privacy.emailMismatch'))
    }
    await remove()
  }

  async function retry() {
    setBusy('retry')
    try {
      await remove()
    } catch (error) {
      if (mounted.current) setDeleteError((error as Error).message)
    }
    if (mounted.current) setBusy(null)
  }

  if (outcome?.status === 'completed') {
    return (
      <div role="alert">
        <ActionBanner
          title={t('people.privacy.review.deleted', {
            name,
            records: recordNames(outcome.review),
          })}
          actions={
            <Button size="sm" onClick={() => onDeleted(userId)}>
              {t('people.privacy.review.done')}
            </Button>
          }
        />
      </div>
    )
  }
  if (failed) {
    return (
      <div role="alert">
        <EmptyState
          icon="cloud-off"
          title={t('people.privacy.loadError')}
          description={failed}
          action={<Button onClick={reload}>{t('common.retry')}</Button>}
        />
      </div>
    )
  }
  if (!plan) return <TableSkeleton label={t('common.loading')} />

  const { deletion } = plan
  const unfinished = outcome ?? deletion?.operation ?? null
  const running = unfinished?.status === 'running'
  const incomplete = unfinished?.status === 'incomplete'

  return (
    <Stack gap="xl">
      {plan.export ? (
        <Stack gap="sm">
          <Text>{t('people.privacy.export.title')}</Text>
          <Text muted small>
            {t('people.privacy.export.covers', {
              records: plan.export.modules.map((id) => t(`people.privacy.covers.${id}`)).join('; '),
            })}
          </Text>
          <Text muted small>
            {t('people.privacy.export.excludes', {
              records: plan.export.excluded
                .map((id) => t(`people.privacy.excluded.${id}`))
                .join('; '),
            })}
          </Text>
          <ButtonRow>
            <Button loading={busy === 'prepare'} disabled={busy !== null} onClick={prepare}>
              {t('people.privacy.export.request')}
            </Button>
            {prepared ? (
              <Button
                variant="primary"
                iconLeft="download"
                loading={busy === 'download'}
                disabled={busy !== null}
                onClick={() => void download(prepared.token)}
              >
                {t('people.privacy.export.download')}
              </Button>
            ) : null}
          </ButtonRow>
          {prepared ? (
            <div role="status">
              <Stack gap="sm">
                <Text small>
                  {t(
                    prepared.complete
                      ? 'people.privacy.export.ready'
                      : 'people.privacy.export.incomplete',
                  )}
                </Text>
                {prepared.review.length > 0 ? (
                  <Text small>
                    {t('people.privacy.review.export', { records: recordNames(prepared.review) })}
                  </Text>
                ) : null}
                {prepared.modules
                  .filter((module) => module.status !== 'included')
                  .map((module) => (
                    <Text muted small key={module.id}>
                      {`${t(`people.privacy.covers.${module.id}`)}: ${t(
                        `people.privacy.status.${module.status}`,
                      )}`}
                    </Text>
                  ))}
              </Stack>
            </div>
          ) : null}
          {exportError ? (
            <div role="alert">
              <Text small>{exportError}</Text>
            </div>
          ) : null}
        </Stack>
      ) : null}

      {deletion ? (
        <Stack gap="sm">
          <Text>{t('people.privacy.delete.title')}</Text>
          {incomplete ? (
            <div role="alert">
              <ActionBanner
                title={t('people.privacy.incomplete')}
                description={t('people.privacy.incompleteAt', {
                  stage: t(`people.privacy.stage.${unfinished.stage ?? 'verify'}`),
                })}
                actions={
                  <Button
                    size="sm"
                    variant="danger"
                    loading={busy === 'retry'}
                    disabled={busy !== null}
                    onClick={() => void retry()}
                  >
                    {t('people.privacy.retry')}
                  </Button>
                }
              />
            </div>
          ) : null}
          {running ? (
            <div role="status">
              <ActionBanner
                title={t('people.privacy.running')}
                actions={
                  <Button
                    size="sm"
                    onClick={() => {
                      setOutcome(null)
                      reload()
                    }}
                  >
                    {t('people.privacy.refresh')}
                  </Button>
                }
              />
            </div>
          ) : null}
          {deleteError ? (
            <div role="alert">
              <Text small>{deleteError}</Text>
            </div>
          ) : null}
          <ButtonRow>
            <Button
              variant="secondary"
              aria-expanded={reviewing}
              onClick={() => setReviewing((value) => !value)}
            >
              {t('people.privacy.delete.review')}
            </Button>
          </ButtonRow>
          {reviewing ? (
            <Stack gap="sm">
              <Text muted small>
                {t('people.privacy.delete.covers', {
                  records: deletion.modules
                    .map((id) => t(`people.privacy.erases.${id}`))
                    .join('; '),
                })}
              </Text>
              <Text muted small>
                {t('people.privacy.delete.retains', {
                  records: deletion.retained
                    .map((id) => t(`people.privacy.retained.${id}`))
                    .join('; '),
                })}
              </Text>
              {deletion.review.length > 0 ? (
                <Text small>
                  {t('people.privacy.review.preview', { records: recordNames(deletion.review) })}
                </Text>
              ) : null}
              <Text small>{t('people.privacy.delete.consequences')}</Text>
              {deletion.blocker ? (
                <div role="status">
                  <Text small>
                    {t(`people.privacy.blocker.${deletion.blocker}`, {
                      missing: deletion.missing.join(', '),
                    })}
                  </Text>
                </div>
              ) : incomplete || running ? null : (
                <ButtonRow>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setTyped('')
                      setConfirming(true)
                    }}
                  >
                    {t('people.privacy.delete.action')}
                  </Button>
                </ButtonRow>
              )}
            </Stack>
          ) : null}
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={t('people.privacy.dialog.title', { name })}
            description={t('people.privacy.dialog.body')}
            confirmLabel={t('people.privacy.delete.action')}
            cancelLabel={t('common.cancel')}
            tone="danger"
            resetKey={typed}
            onConfirm={confirm}
          >
            <FormField label={t('people.privacy.dialog.type', { email })}>
              <Input
                autoComplete="off"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
              />
            </FormField>
          </ConfirmDialog>
        </Stack>
      ) : null}
    </Stack>
  )
}

/**
 * Deletions that did not finish, above the list: once the host account is gone
 * there is no row left to open, and this is where it is retried.
 */
export function IncompleteDeletions({
  api,
  version,
  onChanged,
  onDeleted,
}: {
  api: PeopleApi
  /** Changes when a deletion ran elsewhere, to read the list again. */
  version: number
  onChanged: () => void
  onDeleted: (userId: string) => void
}) {
  const { t } = useAdminKit()
  const toast = useToast()
  const mounted = useMounted()
  const recordNames = useRecordNames()
  // Finished here with records to review: shown until dismissed.
  const [left, setLeft] = useState<{ userId: string; name: string; records: ReviewRecord[] }[]>([])
  const [attempt, setAttempt] = useState(0)
  const [deletions, setDeletions] = useState<PendingDeletion[]>([])
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const requestFailed = t('common.requestFailed')
  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    let current = true
    void settle(api.deletions()).then((result) => {
      if (!current) return
      if (!result || result.error) return setFailed(result?.error?.message || requestFailed)
      setFailed(null)
      setDeletions(result.data.deletions)
    })
    return () => {
      current = false
    }
  }, [api, attempt, version, requestFailed])

  async function retry(deletion: PendingDeletion) {
    const { userId, account } = deletion
    setBusy(userId)
    setErrors((current) => ({ ...current, [userId]: '' }))
    const result = await settle(api.deleteAccount(userId, account?.email ?? ''))
    if (result && !result.error && result.data.status === 'completed') {
      const name = account?.name || account?.email || userId
      const records = result.data.review
      if (records.length > 0) {
        setLeft((current) => [...current, { userId, name, records }])
      } else {
        toast({ tone: 'success', title: t('people.privacy.deleted', { name }) })
      }
      onDeleted(userId)
    } else {
      onChanged()
    }
    if (!mounted.current) return
    setBusy(null)
    if (!result || result.error) {
      setErrors((current) => ({ ...current, [userId]: result?.error?.message || requestFailed }))
    }
    reload()
  }

  if (failed) {
    return (
      <div role="alert">
        <ActionBanner
          title={t('people.privacy.listError')}
          description={failed}
          actions={
            <Button size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    )
  }

  const reviews = left.map(({ userId, name, records }) => (
    <div role="alert" key={`review:${userId}`}>
      <ActionBanner
        title={t('people.privacy.review.deleted', { name, records: recordNames(records) })}
        actions={
          <Button
            size="sm"
            onClick={() => setLeft((current) => current.filter((item) => item.userId !== userId))}
          >
            {t('people.privacy.review.done')}
          </Button>
        }
      />
    </div>
  ))
  const unfinished = deletions.map((deletion) => {
    const who = deletion.account?.email ?? deletion.userId
    const stage = t(`people.privacy.stage.${deletion.stage ?? 'verify'}`)
    const error = errors[deletion.userId]
    return (
      <div role="status" key={deletion.operationId}>
        <ActionBanner
          title={`${t(
            deletion.status === 'running' ? 'people.privacy.running' : 'people.privacy.incomplete',
          )}: ${who}`}
          description={`${t('people.privacy.incompleteAt', { stage })}${error ? ` ${error}` : ''}`}
          actions={
            deletion.status === 'running' ? (
              <Button size="sm" onClick={reload}>
                {t('people.privacy.refresh')}
              </Button>
            ) : (
              <Button
                size="sm"
                loading={busy === deletion.userId}
                disabled={busy !== null}
                aria-label={`${t('people.privacy.retry')}: ${who}`}
                onClick={() => void retry(deletion)}
              >
                {t('people.privacy.retry')}
              </Button>
            )
          }
        />
      </div>
    )
  })
  return [...reviews, ...unfinished]
}
