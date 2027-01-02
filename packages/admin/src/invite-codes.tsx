import type { ListedInviteCode, PeopleApi } from '@admin-kit/people/client'
import {
  ActionBanner,
  Badge,
  Button,
  ButtonRow,
  ConfirmDialog,
  CopyField,
  Dialog,
  Drawer,
  DrawerBody,
  EmptyState,
  FormField,
  Input,
  ListRow,
  Stack,
  TablePagination,
  TableSkeleton,
  Text,
  useAdminKit,
  useToast,
} from '@admin-kit/ui'
import { useEffect, useState } from 'react'
import { formatInstant } from './format'

const PAGE = 25

/** An instant as a `datetime-local` value: the admin's own time, to the minute. */
const localInput = (at: Date) =>
  new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** A dropped connection rejects instead of answering with an error. */
const settle = <T,>(call: Promise<T>) => call.catch(() => null)

const STATUS_TONE = {
  active: 'positive',
  // Open, with every remaining use held by a sign-up under way.
  held: 'warning',
  'used-up': 'neutral',
  expired: 'warning',
  revoked: 'neutral',
  unreadable: 'danger',
} as const

const stateOf = (code: ListedInviteCode) =>
  code.status === 'active' && code.remaining === 0 ? 'held' : code.status

type InviteCodesProps = {
  api: PeopleApi
  maxUses: number
  maxExpiry: string | undefined
  canList: boolean
  canCreate: boolean
  canRevoke: boolean
}

/** Limited sign-up codes: a banner, the list of codes in a drawer and the create dialog. */
export function InviteCodes({
  api,
  maxUses,
  maxExpiry,
  canList,
  canCreate,
  canRevoke,
}: InviteCodesProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ inviteCodes: ListedInviteCode[]; total: number } | null>(
    null,
  )
  const [failed, setFailed] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<ListedInviteCode | null>(null)
  // Each opening of the create dialog starts empty, and drops the last code shown.
  const [creation, setCreation] = useState({ open: false, count: 0 })

  const requestFailed = t('common.requestFailed')
  const reload = () => setAttempt((value) => value + 1)

  useEffect(() => {
    if (!open) return
    // Only the latest request may write.
    let current = true
    setFailed(null)
    void settle(api.inviteCodes({ limit: PAGE, offset })).then((result) => {
      if (!current) return
      if (!result || result.error) {
        setLoaded(null)
        setFailed(result?.error?.message || requestFailed)
        return
      }
      setLoaded(result.data)
    })
    return () => {
      current = false
    }
  }, [api, open, offset, attempt, requestFailed])

  function show(next: boolean) {
    setOpen(next)
    if (next) return
    setLoaded(null)
    setOffset(0)
  }

  const nameOf = (code: ListedInviteCode) => code.label ?? t('people.codes.unnamed')

  /** Throws so the dialog stays open and shows why. */
  async function revoke(code: ListedInviteCode) {
    const result = await settle(api.revokeInviteCode(code.id))
    // It may have been revoked even without an answer: show what the server holds.
    reload()
    if (!result || result.error) throw new Error(result?.error?.message || requestFailed)
    toast(
      result.data.revoked
        ? { tone: 'success', title: t('people.codes.revoked') }
        : { tone: 'info', title: t('people.codes.alreadyRevoked') },
    )
  }

  const usage = (code: ListedInviteCode) =>
    code.used === null
      ? t('people.codes.unknownUsage', { max: code.maxUses })
      : t('people.codes.usage', {
          used: code.used,
          max: code.maxUses,
          remaining: code.remaining,
        })

  const ending = (code: ListedInviteCode) => {
    if (code.revokedAt) {
      return t('people.codes.revokedAt', { time: formatInstant(code.revokedAt, locale) })
    }
    if (!code.expiresAt) return t('people.codes.noExpiry')
    return t(code.status === 'expired' ? 'people.codes.expiredAt' : 'people.codes.expiresAt', {
      time: formatInstant(code.expiresAt, locale),
    })
  }

  return (
    <>
      <ActionBanner
        title={t('people.codes.title')}
        description={t('people.codes.description')}
        actions={
          <>
            {canList ? (
              <Button variant="ghost" onClick={() => show(true)}>
                {t('people.codes.view')}
              </Button>
            ) : null}
            {canCreate ? (
              <Button
                variant="primary"
                iconLeft="plus"
                onClick={() => setCreation(({ count }) => ({ open: true, count: count + 1 }))}
              >
                {t('people.codes.create')}
              </Button>
            ) : null}
          </>
        }
      />

      <Drawer
        open={open}
        onOpenChange={show}
        title={t('people.codes.title')}
        description={t('people.codes.description')}
      >
        <DrawerBody>
          {failed ? (
            <div role="alert">
              <EmptyState
                icon="cloud-off"
                title={t('people.codes.loadError')}
                description={failed}
                action={<Button onClick={reload}>{t('common.retry')}</Button>}
              />
            </div>
          ) : !loaded ? (
            <TableSkeleton label={t('common.loading')} />
          ) : loaded.total === 0 ? (
            <EmptyState icon="mail" title={t('people.codes.empty')} />
          ) : (
            <>
              <div role="list" aria-label={t('people.codes.title')}>
                {loaded.inviteCodes.map((code) => (
                  <ListRow key={code.id}>
                    <Stack gap="sm">
                      <Text>{nameOf(code)}</Text>
                      <div>
                        <Badge tone={STATUS_TONE[stateOf(code)]}>
                          {t(`people.codes.status.${stateOf(code)}`)}
                        </Badge>
                      </div>
                      <Text small>{usage(code)}</Text>
                      {code.held > 0 ? (
                        <Text muted small>
                          {t('people.codes.held', { count: code.held })}
                        </Text>
                      ) : null}
                      <Text muted small>
                        {ending(code)}
                      </Text>
                      <Text muted small>
                        {t('people.codes.createdBy', {
                          actor: code.createdBy.name ?? code.createdBy.email ?? code.createdBy.id,
                          time: formatInstant(code.createdAt, locale),
                        })}
                      </Text>
                      {canRevoke && !code.revokedAt ? (
                        <ButtonRow>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('people.codes.revokeFor', {
                              name: nameOf(code),
                              time: formatInstant(code.createdAt, locale),
                            })}
                            onClick={() => setRevoking(code)}
                          >
                            {t('people.codes.revoke')}
                          </Button>
                        </ButtonRow>
                      ) : null}
                    </Stack>
                  </ListRow>
                ))}
              </div>
              {loaded.total > PAGE ? (
                <TablePagination
                  page={{ offset, limit: PAGE, total: loaded.total }}
                  onPageChange={(next) => {
                    setLoaded(null)
                    setOffset(next)
                  }}
                />
              ) : null}
            </>
          )}
        </DrawerBody>
        {/* Nested, so the drawer stays open behind it. */}
        <ConfirmDialog
          open={revoking !== null}
          onOpenChange={(next) => !next && setRevoking(null)}
          title={t('people.codes.revokeTitle')}
          description={
            revoking ? `${nameOf(revoking)}. ${t('people.codes.revokeBody')}` : undefined
          }
          confirmLabel={t('people.codes.revoke')}
          cancelLabel={t('common.cancel')}
          tone="danger"
          onConfirm={() => (revoking ? revoke(revoking) : undefined)}
        />
      </Drawer>

      <CreateInviteCode
        key={creation.count}
        api={api}
        open={creation.open}
        maxUses={maxUses}
        maxExpiry={maxExpiry}
        onClose={() => setCreation((value) => ({ ...value, open: false }))}
        onChanged={reload}
      />
    </>
  )
}

function CreateInviteCode({
  api,
  open,
  maxUses,
  maxExpiry,
  onClose,
  onChanged,
}: {
  api: PeopleApi
  open: boolean
  maxUses: number
  maxExpiry: string | undefined
  onClose: () => void
  onChanged: () => void
}) {
  const { t, locale } = useAdminKit()
  const [label, setLabel] = useState('')
  const [uses, setUses] = useState('1')
  const [expires, setExpires] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ field?: 'uses' | 'expires'; message: string } | null>(null)
  const [created, setCreated] = useState<{ code: string; link: string | null } | null>(null)

  const latest = maxExpiry ? new Date(maxExpiry) : null

  /** The plaintext code leaves state with the dialog, which stays mounted while closed. */
  function close() {
    setCreated((shown) => shown && { code: '', link: shown.link === null ? null : '' })
    onClose()
  }

  async function submit() {
    const count = Number(uses)
    if (!Number.isInteger(count) || count < 1 || count > maxUses) {
      return setError({ field: 'uses', message: t('people.codes.maxUsesError', { max: maxUses }) })
    }
    // `datetime-local` has no zone: it means the admin's own.
    const at = expires ? new Date(expires) : null
    if (at && !(at.getTime() > Date.now())) {
      return setError({ field: 'expires', message: t('people.codes.expiresError') })
    }
    if (at && latest && at > latest) {
      const time = formatInstant(latest, locale)
      return setError({ field: 'expires', message: t('people.codes.expiresTooLate', { time }) })
    }
    setBusy(true)
    setError(null)
    const result = await settle(
      api.createInviteCode({
        maxUses: count,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(at ? { expiresAt: at.toISOString() } : {}),
      }),
    )
    setBusy(false)
    // Even a lost answer may have left a code behind, to be found and revoked.
    onChanged()
    if (!result || result.error) {
      return setError({ message: result?.error?.message || t('common.requestFailed') })
    }
    setCreated(result.data)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && !busy && close()}
      title={t(created ? 'people.codes.createdTitle' : 'people.codes.create')}
      description={created ? t('people.codes.createdBody') : undefined}
      footer={
        created ? (
          <Button variant="primary" onClick={close}>
            {t('people.codes.done')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>
              {t('people.codes.submit')}
            </Button>
          </>
        )
      }
    >
      {created ? (
        <CopyField
          label={t(created.link !== null ? 'people.codes.link' : 'people.codes.code')}
          value={created.link ?? created.code}
          copyLabel={t(created.link !== null ? 'people.codes.copyLink' : 'people.codes.copyCode')}
          mono
        />
      ) : (
        <Stack gap="lg">
          <FormField label={t('people.codes.label')} hint={t('people.codes.labelHint')}>
            <Input value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} />
          </FormField>
          <FormField
            label={t('people.codes.maxUses')}
            error={error?.field === 'uses' ? error.message : undefined}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={maxUses}
              value={uses}
              onChange={(e) => setUses(e.target.value)}
            />
          </FormField>
          <FormField
            label={t('people.codes.expires')}
            hint={t('people.codes.expiresHint')}
            error={error?.field === 'expires' ? error.message : undefined}
          >
            <Input
              type="datetime-local"
              max={latest ? localInput(latest) : undefined}
              value={expires}
              onChange={(e) => setExpires(e.target.value)}
            />
          </FormField>
          {error && !error.field ? (
            <div role="alert">
              <Text>{error.message}</Text>
            </div>
          ) : null}
        </Stack>
      )}
    </Dialog>
  )
}
