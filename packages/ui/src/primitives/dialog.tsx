import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import * as stylex from '@stylexjs/stylex'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAdminKit } from '../context'
import { usePortalContainer } from '../theme'
import { color, font, layer, motion, radius, space, typeScale, weight } from '../tokens.stylex'
import { Button } from './button'
import { Icon, type IconSource } from './icon'
import { IconButton } from './icon-button'
import { shared } from './shared'

const transitionIn = {
  transitionDuration: motion.slow,
  transitionTimingFunction: motion.easeEntrance,
} as const

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: layer.dialog,
    backgroundColor: color.scrim,
    backdropFilter: 'blur(3px)',
    opacity: { default: 1, '[data-starting-style]': 0, '[data-ending-style]': 0 },
    transitionProperty: 'opacity',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.easeOut,
  },
  popup: {
    boxSizing: 'border-box',
    position: 'fixed',
    zIndex: layer.dialog,
    display: 'flex',
    flexDirection: 'column',
    color: color.textPrimary,
    boxShadow: color.shadowOverlay,
    outline: 'none',
    fontFamily: font.core,
    opacity: { default: 1, '[data-starting-style]': 0, '[data-ending-style]': 0 },
    transitionProperty: 'opacity, transform',
    ...transitionIn,
  },
  modal: {
    top: '50%',
    insetInlineStart: '50%',
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'calc(100vh - 32px)',
    overflowY: 'auto',
    padding: 26,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.xl,
    transform: {
      default: 'translate(-50%, -50%) scale(1)',
      '[data-starting-style]': 'translate(-50%, -50%) scale(0.97)',
      '[data-ending-style]': 'translate(-50%, -50%) scale(0.97)',
    },
  },
  modalWidth: (width: number) => ({ width }),
  drawer: {
    top: 0,
    bottom: 0,
    insetInlineEnd: 0,
    maxWidth: '100vw',
    padding: space.xl,
    // Rounded on the edge that faces the page, flush with the screen edge.
    // The media rules sit on the longhands: a `borderRadius` shorthand loses to
    // them in the compiled stylesheet.
    borderStartStartRadius: { default: radius.xl, '@media (max-width: 480px)': 0 },
    borderEndStartRadius: { default: radius.xl, '@media (max-width: 480px)': 0 },
    borderInlineStartWidth: 1,
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: color.borderSubtle,
    transform: {
      default: 'translateX(0)',
      '[data-starting-style]': 'translateX(100%)',
      '[data-ending-style]': 'translateX(100%)',
    },
  },
  drawerWidth: (width: number) => ({ width }),
  mark: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 42,
    height: 42,
    marginBlockEnd: space.lg,
    borderRadius: 13,
  },
  markNeutral: { backgroundColor: color.surfaceSecondary, color: color.textPrimary },
  markAccent: { backgroundColor: color.accentQuiet, color: color.textAccent },
  markDanger: { backgroundColor: color.dangerQuiet, color: color.dangerText },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  drawerHeader: { padding: 0, marginBlockEnd: 20 },
  modalHeader: { position: 'relative' },
  modalClose: { position: 'absolute', top: 0, insetInlineEnd: 0 },
  modalTitle: { paddingInlineEnd: 42 },
  titles: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flexGrow: 1 },
  title: {
    margin: 0,
    fontFamily: font.display,
    fontSize: typeScale.title2Size,
    fontWeight: weight.regular,
    lineHeight: typeScale.title2Line,
    letterSpacing: typeScale.title2Tracking,
    overflowWrap: 'anywhere',
  },
  description: {
    margin: 0,
    fontSize: typeScale.bodySmSize,
    lineHeight: typeScale.bodySmLine,
    color: color.textSecondary,
  },
  body: { marginBlockStart: space.lg },
  drawerBody: { flexGrow: 1, overflowY: 'auto', padding: 0 },
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: space.sm,
    marginBlockStart: space.lg,
  },
  drawerFooter: {
    marginBlockStart: 0,
    paddingBlock: space.lg,
    paddingInline: 0,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.borderSubtle,
  },
  alert: {
    margin: 0,
    fontSize: typeScale.bodySmSize,
    lineHeight: typeScale.bodySmLine,
    color: color.dangerText,
  },
})

/** @experimental */
export type DialogTone = 'neutral' | 'accent' | 'danger'

const MARK = {
  neutral: styles.markNeutral,
  accent: styles.markAccent,
  danger: styles.markDanger,
}

type SurfaceProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  /** Accessible name of the close button. Defaults to the translated "Close". */
  closeLabel?: string
  /** Width in px. Defaults to 460 for a dialog and a drawer. */
  width?: number
}

function Surface({
  variant,
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  closeLabel,
  width,
  icon,
  tone = 'neutral',
}: SurfaceProps & { variant: 'modal' | 'drawer'; icon?: IconSource; tone?: DialogTone }) {
  const container = usePortalContainer()
  const { t } = useAdminKit()
  const drawer = variant === 'drawer'
  const close = (
    <BaseDialog.Close
      render={
        <IconButton icon="x" label={closeLabel ?? t('common.close')} size="sm" tooltip={false} />
      }
    />
  )
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal container={container}>
        <BaseDialog.Backdrop {...stylex.props(styles.backdrop)} />
        <BaseDialog.Popup
          {...stylex.props(
            styles.popup,
            shared.glassOverlay,
            drawer
              ? [styles.drawer, styles.drawerWidth(width ?? 460)]
              : [styles.modal, styles.modalWidth(width ?? 460)],
          )}
        >
          {!drawer && icon ? (
            <div {...stylex.props(styles.mark, MARK[tone])}>
              <Icon name={icon} size={20} />
            </div>
          ) : null}
          <div {...stylex.props(styles.header, drawer ? styles.drawerHeader : styles.modalHeader)}>
            <div {...stylex.props(styles.titles)}>
              <BaseDialog.Title {...stylex.props(styles.title, !drawer && styles.modalTitle)}>
                {title}
              </BaseDialog.Title>
              {description ? (
                <BaseDialog.Description {...stylex.props(styles.description)}>
                  {description}
                </BaseDialog.Description>
              ) : null}
            </div>
            {drawer ? close : <div {...stylex.props(styles.modalClose)}>{close}</div>}
          </div>
          {children ? (
            <div {...stylex.props(drawer ? styles.drawerBody : styles.body)}>{children}</div>
          ) : drawer ? (
            <div {...stylex.props(styles.drawerBody)} />
          ) : null}
          {footer ? (
            <div {...stylex.props(styles.footer, drawer && styles.drawerFooter)}>{footer}</div>
          ) : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/** @experimental */
export type DialogProps = SurfaceProps & {
  /** A 42px mark above the title. */
  icon?: IconSource
  tone?: DialogTone
}

/**
 * A centered dialog that scales in over a blurred scrim. Focus is trapped
 * inside, Escape closes it and focus returns to what opened it.
 *
 * @experimental
 */
export const Dialog = (props: DialogProps) => <Surface variant="modal" {...props} />

/**
 * A dialog that slides in from the end edge, for the detail of one row.
 *
 * @experimental
 */
export const Drawer = (props: SurfaceProps) => <Surface variant="drawer" {...props} />

/** @experimental */
export type ConfirmDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmLabel: string
  cancelLabel: string
  tone?: 'default' | 'accent' | 'danger'
  /** The mark above the title. A danger dialog defaults to a warning triangle. */
  icon?: IconSource
  closeLabel?: string
  /** Fields the confirmation needs, above any error. */
  children?: ReactNode
  /** Change it when the fields change, to drop an error about the old values. */
  resetKey?: string
  /** The dialog stays open, with the button busy, until this settles. */
  onConfirm: () => void | Promise<void>
}

/** @experimental */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  icon,
  closeLabel,
  children,
  resetKey,
  onConfirm,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { t } = useAdminKit()
  const attempt = useRef(0)

  // Closing, reopening or unmounting abandons a confirm still in flight, so its
  // late result cannot close this dialog or put an old error in it.
  useEffect(() => {
    setBusy(false)
    setError(null)
    return () => {
      attempt.current += 1
    }
  }, [open])

  useEffect(() => setError(null), [resetKey])

  async function confirm() {
    const mine = ++attempt.current
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      if (mine !== attempt.current) return
      setBusy(false)
      onOpenChange(false)
    } catch (cause) {
      if (mine !== attempt.current) return
      setBusy(false)
      const message = cause instanceof Error ? cause.message : String(cause ?? '')
      setError(message || t('common.requestFailed'))
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={title}
      description={description}
      closeLabel={closeLabel}
      icon={icon ?? (tone === 'danger' ? 'triangle-alert' : undefined)}
      tone={tone === 'default' ? 'neutral' : tone}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={busy}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children || error ? (
        <>
          {children}
          {error ? (
            <p role="alert" {...stylex.props(styles.alert)}>
              {error}
            </p>
          ) : null}
        </>
      ) : undefined}
    </Dialog>
  )
}
