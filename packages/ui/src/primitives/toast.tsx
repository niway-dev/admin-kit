import { Toast } from '@base-ui/react/toast'
import * as stylex from '@stylexjs/stylex'
import type { ReactNode } from 'react'
import { usePortalContainer } from '../theme'
import { color, font, radius, space } from '../tokens.stylex'

const styles = stylex.create({
  viewport: {
    position: 'fixed',
    zIndex: 70,
    insetBlockEnd: space.lg,
    insetInlineEnd: space.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    width: 'min(360px, calc(100vw - 32px))',
  },
  root: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.md,
    padding: space.md,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderInlineStartWidth: 4,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    color: color.text,
    boxShadow: `0 8px 24px ${color.shadow}`,
    fontFamily: 'inherit',
  },
  success: { borderInlineStartColor: color.success },
  error: { borderInlineStartColor: color.danger },
  info: { borderInlineStartColor: color.accent },
  title: { margin: 0, fontSize: font.md, fontWeight: 600 },
  description: { margin: 0, fontSize: font.sm, color: color.textMuted },
  close: {
    margin: 0,
    padding: space.xs,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: color.textMuted,
    fontSize: font.lg,
    lineHeight: 1,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${color.accent}` },
  },
})

export type ToastTone = 'success' | 'error' | 'info'

/** Wrap the part of the app that shows toasts. */
export function ToastProvider({
  closeLabel,
  children,
}: {
  closeLabel: string
  children: ReactNode
}) {
  const container = usePortalContainer()
  return (
    <Toast.Provider>
      {children}
      <Toast.Portal container={container}>
        <Toast.Viewport {...stylex.props(styles.viewport)}>
          <ToastList closeLabel={closeLabel} />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  )
}

function ToastList({ closeLabel }: { closeLabel: string }) {
  const { toasts } = Toast.useToastManager()
  return toasts.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      {...stylex.props(styles.root, styles[(toast.type as ToastTone) ?? 'info'] ?? styles.info)}
    >
      <Toast.Content>
        <Toast.Title {...stylex.props(styles.title)} />
        <Toast.Description {...stylex.props(styles.description)} />
      </Toast.Content>
      <Toast.Close aria-label={closeLabel} {...stylex.props(styles.close)}>
        ×
      </Toast.Close>
    </Toast.Root>
  ))
}

/** Shows a toast. The text is announced to screen readers when it appears. */
export function useToast() {
  const manager = Toast.useToastManager()
  return (tone: ToastTone, title: string, description?: string) =>
    manager.add({ type: tone, title, description })
}
