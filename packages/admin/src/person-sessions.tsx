import type { ListedSession, ListedSessions, PeopleApi } from '@admin-kit/people/client'
import {
  Badge,
  Button,
  ButtonRow,
  ConfirmDialog,
  EmptyState,
  ListRow,
  Stack,
  TableSkeleton,
  Text,
  useAdminKit,
  useToast,
} from '@admin-kit/ui'
import { useEffect, useState } from 'react'
import { formatInstant } from './format'

/** A dropped connection rejects instead of answering with an error. */
const settle = <T,>(call: Promise<T>) => call.catch(() => null)

type Ending = { session: ListedSession } | 'all'

type PersonSessionsProps = {
  api: PeopleApi
  userId: string
  name: string
  email: string
  canList: boolean
  canRevoke: boolean
  canRevokeAll: boolean
}

/**
 * Where one person is signed in. Another `userId` starts over, so no list, dialog
 * or late answer of one account lands on the next.
 */
export function PersonSessions(props: PersonSessionsProps) {
  return <SessionsOfOnePerson key={props.userId} {...props} />
}

function SessionsOfOnePerson({
  api,
  userId,
  name,
  email,
  canList,
  canRevoke,
  canRevokeAll,
}: PersonSessionsProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<ListedSessions | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [ending, setEnding] = useState<Ending | null>(null)
  // The admin ended the session they are using: nothing more can be read.
  const [signedOut, setSignedOut] = useState(false)

  const requestFailed = t('common.requestFailed')
  const reload = () => setAttempt((value) => value + 1)

  useEffect(() => {
    if (!canList || signedOut) return
    // Only the latest request may write.
    let current = true
    setFailed(null)
    void settle(api.sessions(userId)).then((result) => {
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
  }, [api, userId, attempt, canList, signedOut, requestFailed])

  const deviceOf = (session: ListedSession) => session.device ?? t('people.sessions.unknownDevice')
  // Unknown without the list: the confirmation then says what it would mean.
  const ownAccount = loaded?.ownAccount

  /** Throws so the dialog stays open and shows why. */
  async function end(request: Ending) {
    if (request === 'all') {
      const result = await settle(api.revokeAllSessions(userId))
      if (!result || result.error) return failedToEnd(result?.error?.message)
      toast({ tone: 'success', title: t('people.sessions.allEnded', { name }) })
      if (result.data.ownAccount || loaded?.sessions.some((item) => item.current)) {
        return setSignedOut(true)
      }
      return forget(() => false)
    }
    const { id, current } = request.session
    const result = await settle(api.revokeSession(userId, id))
    if (!result || result.error) return failedToEnd(result?.error?.message)
    toast(
      result.data.revoked
        ? { tone: 'success', title: t('people.sessions.ended', { name }) }
        : { tone: 'info', title: t('people.sessions.alreadyEnded') },
    )
    if (current) return setSignedOut(true)
    forget((item) => item.id !== id)
  }

  function failedToEnd(message: string | undefined): never {
    // It may have ended some: show what the host still holds.
    reload()
    throw new Error(message || requestFailed)
  }

  /** Takes the ended sessions off the screen at once; the reload says what is left. */
  function forget(keep: (session: ListedSession) => boolean) {
    setLoaded((list) => list && { ...list, sessions: list.sessions.filter(keep) })
    reload()
  }

  if (signedOut) {
    return (
      <div role="status">
        <Text>{t('people.sessions.signedOut')}</Text>
      </div>
    )
  }

  const body = () => {
    if (!ending) return undefined
    if (ending === 'all') {
      if (ownAccount) return t('people.sessions.endAllOwnBody')
      const others = t('people.sessions.endAllBody', { email })
      return ownAccount === false ? others : `${others} ${t('people.sessions.endAllMaybeOwn')}`
    }
    return ending.session.current
      ? t('people.sessions.endCurrentBody')
      : t('people.sessions.endBody', {
          name,
          device: deviceOf(ending.session),
          time: formatInstant(ending.session.createdAt, locale),
        })
  }

  const delay = loaded?.revocationDelaySeconds ?? 0

  return (
    <Stack gap="lg">
      <Text muted small>
        {t('people.sessions.title')}
      </Text>
      {delay > 0 && (canRevoke || canRevokeAll) ? (
        <Text muted small>
          {t('people.sessions.delay', { minutes: Math.ceil(delay / 60) })}
        </Text>
      ) : null}
      {!canList ? (
        <Text muted small>
          {t('people.sessions.noList')}
        </Text>
      ) : failed ? (
        <div role="alert">
          <EmptyState
            icon="cloud-off"
            title={t('people.sessions.loadError')}
            description={failed}
            action={<Button onClick={reload}>{t('common.retry')}</Button>}
          />
        </div>
      ) : !loaded ? (
        <TableSkeleton label={t('common.loading')} />
      ) : loaded.sessions.length === 0 ? (
        <EmptyState icon="users" title={t('people.sessions.empty')} />
      ) : (
        <div role="list" aria-label={t('people.sessions.title')}>
          {loaded.sessions.map((session) => (
            <ListRow key={session.id}>
              <Stack gap="sm">
                <Text>{deviceOf(session)}</Text>
                {session.current ? (
                  <div>
                    <Badge tone="accent">{t('people.sessions.current')}</Badge>
                  </div>
                ) : null}
                <Text muted small>
                  {t('people.sessions.started', {
                    time: formatInstant(session.createdAt, locale),
                  })}
                </Text>
                <Text muted small>
                  {t('people.sessions.expires', {
                    time: formatInstant(session.expiresAt, locale),
                  })}
                </Text>
                {canRevoke ? (
                  <ButtonRow>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('people.sessions.endFor', {
                        device: deviceOf(session),
                        time: formatInstant(session.createdAt, locale),
                      })}
                      onClick={() => setEnding({ session })}
                    >
                      {t('people.sessions.end')}
                    </Button>
                  </ButtonRow>
                ) : null}
              </Stack>
            </ListRow>
          ))}
        </div>
      )}
      {loaded?.truncated ? (
        <Text muted small>
          {t(canRevokeAll ? 'people.sessions.truncated' : 'people.sessions.truncatedOnly', {
            count: loaded.sessions.length,
          })}
        </Text>
      ) : null}
      {canRevokeAll ? (
        <ButtonRow>
          <Button variant="danger" onClick={() => setEnding('all')}>
            {t('people.sessions.endAll')}
          </Button>
        </ButtonRow>
      ) : null}
      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        title={t(ending === 'all' ? 'people.sessions.endAllTitle' : 'people.sessions.endTitle', {
          name,
        })}
        description={body()}
        confirmLabel={t(ending === 'all' ? 'people.sessions.endAll' : 'people.sessions.end')}
        cancelLabel={t('common.cancel')}
        tone="danger"
        onConfirm={() => (ending ? end(ending) : undefined)}
      />
    </Stack>
  )
}
