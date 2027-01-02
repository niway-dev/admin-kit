import * as stylex from '@stylexjs/stylex'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { FeedbackStatus, PublicFeedbackList } from '@admin-kit/feedback/client'
import type { AdminKitClient } from '../client'
import { useAdminKit } from '../context'
import { Button } from '../primitives/button'
import { Badge, Card, Skeleton, Text, type BadgeTone } from '../primitives/display'
import { FormField, Input } from '../primitives/input'
import { Select } from '../primitives/select'
import { TablePagination } from '../primitives/table'
import { Textarea } from '../primitives/textarea'
import { ThemeRoot } from '../theme'
import { color, font, space, typeScale } from '../tokens.stylex'

const styles = stylex.create({
  root: { display: 'flex', flexDirection: 'column', gap: space.xl, maxWidth: 640 },
  form: { display: 'flex', flexDirection: 'column', gap: space.lg, margin: 0 },
  trap: { position: 'absolute', insetInlineStart: -10000, width: 1, height: 1, overflow: 'hidden' },
  heading: {
    margin: 0,
    fontFamily: font.core,
    fontSize: typeScale.bodySize,
    color: color.textPrimary,
  },
  section: { display: 'flex', flexDirection: 'column', gap: space.md },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.md,
    margin: 0,
    padding: 0,
    listStyle: 'none',
  },
  // `Card` is only a frame: the content brings its own padding.
  item: { display: 'flex', flexDirection: 'column', gap: space.sm, padding: space.lg },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  title: {
    margin: 0,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    color: color.textPrimary,
    overflowWrap: 'anywhere',
  },
  body: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  status: {
    margin: 0,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    lineHeight: typeScale.bodySmLine,
    color: color.textPrimary,
  },
  success: { color: color.positiveText },
  danger: { color: color.dangerText },
})

const STATUS_TONE: Record<FeedbackStatus, BadgeTone> = {
  open: 'neutral',
  planned: 'accent',
  in_progress: 'warning',
  shipped: 'positive',
  closed: 'neutral',
}

/** One page of shared ideas. */
const PAGE = 20

export type FeedbackWidgetProps = {
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
  /**
   * The hidden bot-trap field. Match the backend's `honeypotField` if you
   * renamed it. Default: `website`.
   */
  honeypotField?: string
  /** Called after the server accepts an idea. */
  onSubmitted?: () => void
  /** A captcha token the page already holds, as in `WaitlistForm`. @experimental */
  captchaToken?: string
  /**
   * Renders your captcha widget above the send button, as in `WaitlistForm`:
   * call `onToken`, and use `attempt` as the widget's `key`. @experimental
   */
  renderCaptcha?: (props: { onToken: (token: string | null) => void; attempt: number }) => ReactNode
}

type Notice = { tone: 'success' | 'danger'; text: string }

/**
 * Lets a signed-in person send an idea, and vote on the ones a moderator
 * shared. An idea sent here is private until a moderator publishes it. Renders
 * nothing when the backend has no feedback add-on.
 */
export function FeedbackWidget({
  client: clientProp,
  honeypotField = 'website',
  onSubmitted,
  captchaToken,
  renderCaptcha,
}: FeedbackWidgetProps) {
  const kit = useAdminKit()
  const { t, accent, theme } = kit
  const feedback = (clientProp ?? kit.client)?.feedback

  const [data, setData] = useState<PublicFeedbackList | null>(null)
  const [absent, setAbsent] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [offset, setOffset] = useState(0)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [category, setCategory] = useState('')
  const [trap, setTrap] = useState('')
  const [errors, setErrors] = useState<{ title?: string; body?: string }>({})
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [voting, setVoting] = useState<ReadonlySet<string>>(new Set())
  const [voteNotice, setVoteNotice] = useState<string | null>(null)
  const [widgetToken, setWidgetToken] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  // Only the latest request may write state.
  const requestId = useRef(0)
  const load = useCallback(async () => {
    if (!feedback) return
    const id = ++requestId.current
    const result = await feedback.public({ limit: PAGE, offset }).catch(() => null)
    if (id !== requestId.current) return
    if (result?.data) {
      setLoadFailed(false)
      setData(result.data)
    } else if (result?.error?.status === 404) {
      setAbsent(true)
    } else {
      setLoadFailed(true)
    }
  }, [feedback, offset])

  useEffect(() => {
    void load()
  }, [load])

  if (!feedback || absent) return null

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!feedback) return
    const next = {
      ...(title.trim() ? {} : { title: t('form.required') }),
      ...(body.trim() ? {} : { body: t('form.required') }),
    }
    setErrors(next)
    setNotice(null)
    if (Object.keys(next).length > 0) return
    const token = captchaToken || widgetToken
    if (renderCaptcha && !token) {
      setNotice({ tone: 'danger', text: t('form.captchaRequired') })
      return
    }

    setSending(true)
    const result = await feedback
      .submit(
        { title, body, ...(category ? { category } : {}), [honeypotField]: trap },
        token ? { captchaToken: token } : {},
      )
      .catch(() => null)
    setSending(false)
    if (renderCaptcha) {
      setWidgetToken(null)
      setAttempt((n) => n + 1)
    }
    if (!result?.data) {
      // The draft stays as it is, so nothing has to be typed again.
      const status = result?.error?.status
      setNotice({
        tone: 'danger',
        text: t(
          status === 429
            ? 'feedback.rateLimited'
            : status === 401
              ? 'feedback.signIn'
              : 'feedback.failed',
        ),
      })
      return
    }
    setTitle('')
    setBody('')
    setCategory('')
    setNotice({ tone: 'success', text: t('feedback.sent') })
    onSubmitted?.()
  }

  async function vote(itemId: string, voted: boolean) {
    if (!feedback) return
    setVoting((ids) => new Set(ids).add(itemId))
    setVoteNotice(null)
    const result = await feedback.vote(itemId, voted).catch(() => null)
    setVoting((ids) => new Set([...ids].filter((id) => id !== itemId)))
    if (result?.data) {
      const saved = result.data
      setData((current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) =>
                item.id === saved.itemId
                  ? { ...item, voted: saved.voted, votes: saved.votes }
                  : item,
              ),
            }
          : current,
      )
      return
    }
    const status = result?.error?.status
    // Unpublished or closed since the list was read.
    if (status === 404 || status === 409) {
      setVoteNotice(t('feedback.voteGone'))
      void load()
    } else {
      setVoteNotice(
        t(
          status === 429
            ? 'feedback.rateLimited'
            : status === 401
              ? 'feedback.signIn'
              : 'feedback.voteFailed',
        ),
      )
    }
  }

  const loadError = loadFailed ? (
    <div role="alert" {...stylex.props(styles.section)}>
      <p {...stylex.props(styles.status, styles.danger)}>{t('feedback.loadFailed')}</p>
      <div {...stylex.props(styles.row)}>
        <Button onClick={() => void load()}>{t('common.retry')}</Button>
      </div>
    </div>
  ) : null

  if (!data) {
    return (
      <ThemeRoot accent={accent} theme={theme}>
        <div {...stylex.props(styles.root)}>
          {loadError ?? (
            <div
              {...stylex.props(styles.section)}
              aria-busy="true"
              aria-label={t('common.loading')}
            >
              <Skeleton height={36} />
              <Skeleton height={84} />
            </div>
          )}
        </div>
      </ThemeRoot>
    )
  }

  return (
    <ThemeRoot accent={accent} theme={theme}>
      <div {...stylex.props(styles.root)}>
        <section {...stylex.props(styles.section)}>
          <h2 {...stylex.props(styles.heading)}>{t('feedback.heading')}</h2>
          {data.signedIn ? (
            <form onSubmit={(e) => void submit(e)} noValidate {...stylex.props(styles.form)}>
              <FormField label={t('feedback.titleLabel')} name="title" error={errors.title}>
                <Input
                  name="title"
                  required
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </FormField>
              <FormField label={t('feedback.detailsLabel')} name="body" error={errors.body}>
                <Textarea
                  name="body"
                  required
                  rows={4}
                  maxLength={2000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </FormField>
              {data.categories.length > 0 ? (
                <FormField label={t('feedback.categoryLabel')} name="category">
                  <Select
                    name="category"
                    aria-label={t('feedback.categoryLabel')}
                    value={category}
                    onValueChange={setCategory}
                    options={[
                      { value: '', label: t('feedback.noCategory') },
                      ...data.categories.map((value) => ({ value, label: value })),
                    ]}
                  />
                </FormField>
              ) : null}
              <div aria-hidden="true" {...stylex.props(styles.trap)}>
                <label>
                  Website
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    name={honeypotField}
                    value={trap}
                    onChange={(e) => setTrap(e.target.value)}
                  />
                </label>
              </div>
              {renderCaptcha ? renderCaptcha({ onToken: setWidgetToken, attempt }) : null}
              <Button type="submit" variant="primary" loading={sending} fullWidth>
                {sending ? t('feedback.sending') : t('feedback.send')}
              </Button>
              <div role="status" aria-live="polite">
                {notice ? (
                  <p
                    {...stylex.props(
                      styles.status,
                      notice.tone === 'success' ? styles.success : styles.danger,
                    )}
                  >
                    {notice.text}
                  </p>
                ) : null}
              </div>
            </form>
          ) : (
            <Text muted>{t('feedback.signIn')}</Text>
          )}
        </section>

        <section {...stylex.props(styles.section)}>
          <h2 {...stylex.props(styles.heading)}>{t('feedback.ideas')}</h2>
          <div role="status" aria-live="polite">
            {voteNotice ? (
              <p {...stylex.props(styles.status, styles.danger)}>{voteNotice}</p>
            ) : null}
          </div>
          {loadError}
          {data.items.length === 0 ? (
            <Text muted>{t('feedback.empty')}</Text>
          ) : (
            <ul role="list" {...stylex.props(styles.list)}>
              {data.items.map((item) => {
                const closed = item.status === 'closed'
                return (
                  <li key={item.id}>
                    <Card>
                      <div {...stylex.props(styles.item)}>
                        <div {...stylex.props(styles.row)}>
                          <h3 {...stylex.props(styles.title)}>{item.title}</h3>
                          <Badge tone={STATUS_TONE[item.status]}>
                            {t(`feedback.status.${item.status}`)}
                          </Badge>
                          {item.category ? <Badge>{item.category}</Badge> : null}
                        </div>
                        <div {...stylex.props(styles.body)}>
                          <Text muted>{item.body}</Text>
                        </div>
                        <div {...stylex.props(styles.row)}>
                          {data.signedIn ? (
                            <Button
                              size="sm"
                              variant={item.voted ? 'secondary' : 'primary'}
                              disabled={closed || voting.has(item.id)}
                              aria-label={t(
                                item.voted ? 'feedback.removeVoteFor' : 'feedback.voteFor',
                                { title: item.title },
                              )}
                              onClick={() => void vote(item.id, !item.voted)}
                            >
                              {t(item.voted ? 'feedback.removeVote' : 'feedback.vote')}
                            </Button>
                          ) : null}
                          <Text small>
                            {item.votes === 1
                              ? t('feedback.votesOne')
                              : t('feedback.votes', { count: item.votes })}
                          </Text>
                          {closed ? (
                            <Text muted small>
                              {t('feedback.votingClosed')}
                            </Text>
                          ) : null}
                        </div>
                      </div>
                    </Card>
                  </li>
                )
              })}
            </ul>
          )}
          {data.total > PAGE ? (
            // The page of the list on screen, not the one asked for: a load can fail.
            <TablePagination
              page={{ offset: data.offset, limit: PAGE, total: data.total }}
              onPageChange={(next) => (next === offset ? void load() : setOffset(next))}
            />
          ) : null}
        </section>
      </div>
    </ThemeRoot>
  )
}
