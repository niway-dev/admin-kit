import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import * as stylex from '@stylexjs/stylex'
import { useState, type ReactNode } from 'react'
import { usePortalContainer } from '../theme'
import { color, font, radius, space } from '../tokens.stylex'
import { Button } from './button'

const styles = stylex.create({
  backdrop: { position: 'fixed', inset: 0, zIndex: 50, backgroundColor: color.overlay },
  popup: {
    boxSizing: 'border-box',
    position: 'fixed',
    zIndex: 51,
    display: 'flex',
    flexDirection: 'column',
    gap: space.lg,
    backgroundColor: color.surface,
    color: color.text,
    boxShadow: `0 16px 48px ${color.shadow}`,
    outline: 'none',
    fontFamily: 'inherit',
  },
  modal: {
    top: '50%',
    insetInlineStart: '50%',
    transform: 'translate(-50%, -50%)',
    width: 'min(440px, calc(100vw - 32px))',
    padding: space.xl,
    borderRadius: radius.lg,
  },
  drawer: {
    top: 0,
    bottom: 0,
    insetInlineEnd: 0,
    width: 'min(440px, 100vw)',
    padding: space.xl,
    overflowY: 'auto',
    borderInlineStartWidth: 1,
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: color.border,
  },
  header: { display: 'flex', flexDirection: 'column', gap: space.xs },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: space.sm, flexWrap: 'wrap' },
  title: { margin: 0, fontSize: font.xl, fontWeight: 600, lineHeight: 1.25 },
  description: { margin: 0, color: color.textMuted, fontSize: font.md },
})

type SurfaceProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
}

function Surface({
  variant,
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
}: SurfaceProps & { variant: 'modal' | 'drawer' }) {
  const container = usePortalContainer()
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal container={container}>
        <BaseDialog.Backdrop {...stylex.props(styles.backdrop)} />
        <BaseDialog.Popup {...stylex.props(styles.popup, styles[variant])}>
          <div {...stylex.props(styles.header)}>
            <BaseDialog.Title {...stylex.props(styles.title)}>{title}</BaseDialog.Title>
            {description ? (
              <BaseDialog.Description {...stylex.props(styles.description)}>
                {description}
              </BaseDialog.Description>
            ) : null}
          </div>
          {children}
          {footer ? <div {...stylex.props(styles.footer)}>{footer}</div> : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/** A centered dialog. Focus is trapped and Escape closes it. */
export const Dialog = (props: SurfaceProps) => <Surface variant="modal" {...props} />

/** A dialog docked to the end edge, for the detail of one row. */
export const Drawer = (props: SurfaceProps) => <Surface variant="drawer" {...props} />

export type ConfirmDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmLabel: string
  cancelLabel: string
  tone?: 'default' | 'danger'
  /** The dialog stays open, with the button busy, until this settles. */
  onConfirm: () => void | Promise<void>
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  onConfirm,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  async function confirm() {
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
      onOpenChange(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            disabled={busy}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  )
}
