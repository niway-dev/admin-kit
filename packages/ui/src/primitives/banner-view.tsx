import { isAllowedBannerLink } from '@admin-kit/banners/link'
import * as stylex from '@stylexjs/stylex'
import type { KeyboardEvent } from 'react'
import { useAdminKit } from '../context'
import { color, font, radius, weight } from '../tokens.stylex'
import { IconButton } from './icon-button'
import { shared } from './shared'

const styles = stylex.create({
  root: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    width: '100%',
    padding: '12px 16px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: radius.md,
    fontFamily: font.core,
    overflowWrap: 'anywhere',
  },
  info: { backgroundColor: color.surfaceSecondary, borderColor: color.borderStrong },
  success: { backgroundColor: color.positiveQuiet, borderColor: color.positive },
  warning: { backgroundColor: color.warningQuiet, borderColor: color.warning },
  critical: { backgroundColor: color.dangerQuiet, borderColor: color.danger },
  text: { flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 },
  title: { margin: 0, fontSize: 'inherit', fontWeight: weight.medium, color: color.textPrimary },
  body: { margin: 0, color: color.textPrimary, whiteSpace: 'pre-line' },
  link: {
    alignSelf: 'flex-start',
    color: color.textAccent,
    fontWeight: weight.medium,
    textDecorationLine: 'underline',
    borderRadius: 4,
  },
  error: { margin: 0, color: color.dangerText },
})

export type BannerViewProps = {
  title: string
  body: string
  cta?: { label: string; href: string } | null
  tone?: 'info' | 'success' | 'warning' | 'critical'
  /** Shows the close button; Escape inside the banner does the same. */
  onDismiss?: () => void
  dismissing?: boolean
  /** Why the last dismissal failed. */
  error?: string
}

/** How an announcement looks: the slot renders it, and so does the panel's preview. */
export function BannerView({
  title,
  body,
  cta,
  tone = 'info',
  onDismiss,
  dismissing,
  error,
}: BannerViewProps) {
  const { t } = useAdminKit()
  // The server's rule, so the panel's preview offers no link it would refuse.
  const href = cta && isAllowedBannerLink(cta.href) ? cta.href : null

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && onDismiss && !dismissing) {
      event.stopPropagation()
      onDismiss()
    }
  }

  return (
    <div
      role="region"
      aria-label={title}
      onKeyDown={onKeyDown}
      {...stylex.props(styles.root, styles[tone])}
    >
      <div {...stylex.props(styles.text)}>
        <p {...stylex.props(styles.title)}>{title}</p>
        <p {...stylex.props(styles.body)}>{body}</p>
        {cta && href ? (
          <a href={href} rel="noopener noreferrer" {...stylex.props(styles.link, shared.focusRing)}>
            {cta.label}
          </a>
        ) : null}
        {error ? (
          <p role="alert" {...stylex.props(styles.error)}>
            {error}
          </p>
        ) : null}
      </div>
      {onDismiss ? (
        <IconButton
          icon="x"
          size="sm"
          label={t('banners.dismiss')}
          tooltip={false}
          disabled={dismissing}
          onClick={onDismiss}
        />
      ) : null}
    </div>
  )
}
