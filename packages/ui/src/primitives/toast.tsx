import { Toast } from '@base-ui/react/toast'
import * as stylex from '@stylexjs/stylex'
import { useCallback, useRef, type ReactNode } from 'react'
import { usePortalContainer } from '../theme'
import { color, font, layer, motion, radius, space, typeScale, weight } from '../tokens.stylex'
import { Icon, type IconName } from './icon'
import { IconButton } from './icon-button'

const styles = stylex.create({
  viewport: {
    position: 'fixed',
    zIndex: layer.toast,
    insetBlockEnd: space.xl,
    insetInlineStart: '50%',
    transform: 'translateX(-50%)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space.sm,
    width: 'min(420px, calc(100vw - 32px))',
  },
  root: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    minHeight: 44,
    paddingBlock: 10,
    paddingInlineStart: 14,
    paddingInlineEnd: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    backgroundColor: color.surfaceCard,
    color: color.textPrimary,
    boxShadow: color.shadowLg,
    fontFamily: font.core,
    // Rises 6px into place; the same in reverse when it leaves.
    opacity: { default: 1, '[data-starting-style]': 0, '[data-ending-style]': 0 },
    transform: {
      default: 'translateY(0)',
      '[data-starting-style]': 'translateY(6px)',
      '[data-ending-style]': 'translateY(6px)',
    },
    transitionProperty: 'opacity, transform',
    transitionDuration: motion.slow,
    transitionTimingFunction: motion.easeEntrance,
  },
  icon: { display: 'inline-flex', flexShrink: 0 },
  success: { color: color.positiveText },
  error: { color: color.dangerText },
  warning: { color: color.warningText },
  info: { color: color.textSecondary },
  content: { display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, minWidth: 0 },
  title: {
    margin: 0,
    fontSize: typeScale.bodySmSize,
    fontWeight: weight.regular,
    lineHeight: typeScale.bodySmLine,
  },
  description: {
    margin: 0,
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.textSecondary,
  },
})

/** @experimental */
export type ToastTone = 'success' | 'error' | 'warning' | 'info'

const ICON: Record<ToastTone, IconName> = {
  success: 'circle-check',
  error: 'circle-alert',
  warning: 'triangle-alert',
  info: 'info',
}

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
  return toasts.map((toast) => {
    const tone = (toast.type as ToastTone | undefined) ?? 'info'
    const known: ToastTone = tone in ICON ? tone : 'info'
    return (
      <Toast.Root key={toast.id} toast={toast} {...stylex.props(styles.root)}>
        <span {...stylex.props(styles.icon, styles[known])}>
          <Icon name={ICON[known]} size={16} />
        </span>
        <Toast.Content {...stylex.props(styles.content)}>
          <Toast.Title {...stylex.props(styles.title)} />
          <Toast.Description {...stylex.props(styles.description)} />
        </Toast.Content>
        <Toast.Close
          render={<IconButton icon="x" label={closeLabel} size="sm" tooltip={false} />}
        />
      </Toast.Root>
    )
  })
}

/** @experimental */
export type ToastOptions = {
  tone: ToastTone
  title: string
  description?: string
}

/**
 * Shows a toast. The text is announced to screen readers when it appears.
 * The returned function keeps its identity across renders.
 *
 * @experimental
 */
export function useToast() {
  const manager = Toast.useToastManager()
  const current = useRef(manager)
  current.current = manager
  return useCallback(({ tone, title, description }: ToastOptions) => {
    current.current.add({ type: tone, title, description })
  }, [])
}
