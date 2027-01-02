import * as stylex from '@stylexjs/stylex'
import { useEffect, useState } from 'react'
import type { AdminKitClient } from '../client'
import { Button } from '../primitives/button'
import { CopyField } from '../primitives/copy-field'
import { Skeleton } from '../primitives/display'
import { useAdminKit } from '../context'
import { ThemeRoot } from '../theme'
import { color, font, space, typeScale, weight } from '../tokens.stylex'

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.lg,
    maxWidth: 420,
    fontFamily: font.core,
    color: color.textPrimary,
  },
  figures: { display: 'flex', flexWrap: 'wrap', gap: space.lg, margin: 0 },
  figure: { display: 'flex', flexDirection: 'column', gap: space.s2, minWidth: 140 },
  term: {
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    fontWeight: weight.medium,
  },
  value: {
    margin: 0,
    fontFamily: font.mono,
    fontSize: typeScale.bodySmSize,
    lineHeight: typeScale.bodySmLine,
  },
  text: { margin: 0, fontSize: typeScale.bodySmSize, lineHeight: typeScale.bodySmLine },
  danger: { color: color.dangerText },
})

export type WaitlistReferralProps = {
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
  /**
   * The status token the host emailed on join. Leave it out for a signed-in
   * visitor asking about their own entry.
   */
  token?: string
  /** The link to share, built from this person's code: the page that passes it to `WaitlistForm`. */
  shareUrl: (code: string) => string
}

type State =
  | { kind: 'loading' }
  | { kind: 'failed' }
  /** `null` when the server has no `referrals`. */
  | { kind: 'ready'; referral: { code: string; verified: number; rank: number | null } | null }

/**
 * A person's own share link, verified referrals and referral rank, read through
 * the protected `/waitlist/status`. Renders nothing when referrals are off.
 * @experimental
 */
export function WaitlistReferral({ client: clientProp, token, shareUrl }: WaitlistReferralProps) {
  const kit = useAdminKit()
  const { t, accent, theme } = kit
  const waitlist = (clientProp ?? kit.client)?.waitlist

  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!waitlist) return
    let cancelled = false
    setState({ kind: 'loading' })
    void waitlist.status(token ? { token } : {}).then((result) => {
      if (cancelled) return
      if (result.error) {
        setState({ kind: 'failed' })
        return
      }
      const referral = result.data.referral
      setState({
        kind: 'ready',
        referral: referral
          ? { code: referral.code, verified: referral.verifiedReferrals, rank: referral.rank }
          : null,
      })
    })
    return () => {
      cancelled = true
    }
  }, [waitlist, token, attempt])

  if (!waitlist) return null
  if (state.kind === 'ready' && !state.referral) return null

  return (
    <ThemeRoot accent={accent} theme={theme}>
      {state.kind === 'loading' ? (
        <div {...stylex.props(styles.root)} aria-busy="true" aria-label={t('common.loading')}>
          <Skeleton height={42} />
          <Skeleton height={36} />
        </div>
      ) : state.kind === 'failed' ? (
        <div {...stylex.props(styles.root)}>
          <p role="alert" {...stylex.props(styles.text, styles.danger)}>
            {t('referral.failed')}
          </p>
          <div>
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              {t('common.retry')}
            </Button>
          </div>
        </div>
      ) : (
        <div {...stylex.props(styles.root)}>
          <CopyField label={t('referral.share')} value={shareUrl(state.referral!.code)} mono />
          <dl {...stylex.props(styles.figures)}>
            <div {...stylex.props(styles.figure)}>
              <dt {...stylex.props(styles.term)}>{t('referral.verified')}</dt>
              <dd {...stylex.props(styles.value)}>{state.referral!.verified}</dd>
            </div>
            <div {...stylex.props(styles.figure)}>
              <dt {...stylex.props(styles.term)}>{t('referral.rank')}</dt>
              <dd {...stylex.props(styles.value)}>
                {state.referral!.rank === null
                  ? t('referral.unranked')
                  : `#${state.referral!.rank}`}
              </dd>
            </div>
          </dl>
          <p {...stylex.props(styles.text)}>{t('referral.hint')}</p>
        </div>
      )}
    </ThemeRoot>
  )
}
