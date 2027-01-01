import * as stylex from '@stylexjs/stylex'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { color, font, layer, radius, space, typeScale, weight } from '../tokens.stylex'
import { Icon, type IconSource } from './icon'
import { useInsidePortalRoot, usePortalContainer } from '../theme'
import { isSafeUrl, safeUrl } from '../url'
import { shared } from './shared'

const styles = stylex.create({
  stack: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  cluster: {
    display: 'flex',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    minWidth: 0,
  },
  gapXs: { gap: space.xs },
  gapSm: { gap: space.sm },
  gapMd: { gap: space.md },
  gapLg: { gap: space.lg },
  gapXl: { gap: space.xl },
  gapXxl: { gap: space.xxl },
  between: { justifyContent: 'space-between' },
  end: { justifyContent: 'flex-end' },
  grid: {
    display: 'grid',
    gap: space.md,
  },
  gridColumns: (minColumnWidth: number) => ({
    gridTemplateColumns: `repeat(auto-fit, minmax(${minColumnWidth}px, 1fr))`,
  }),
  page: {
    boxSizing: 'border-box',
    minHeight: '100%',
    padding: space.xl,
    backgroundColor: color.surfacePage,
    '@media (max-width: 640px)': { padding: space.lg },
  },
  padded: { padding: space.xl },
  logo: { width: 32, height: 32, objectFit: 'contain', borderRadius: radius.sm },

  tile: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 0,
    paddingBlock: 14,
    paddingInline: 18,
    margin: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    boxShadow: color.shadowXs,
    color: color.textPrimary,
    fontFamily: font.core,
    textAlign: 'start',
  },
  tileButton: {
    cursor: 'pointer',
    width: '100%',
    borderColor: { default: color.borderSubtle, ':hover': color.borderStrong },
  },
  // A selected tile takes a near-black border and ring, not the accent.
  tileSelected: {
    borderColor: { default: color.textPrimary, ':hover': color.textPrimary },
    boxShadow: `0 0 0 1px ${color.textPrimary}`,
  },
  tileLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: typeScale.captionSize,
    fontWeight: weight.regular,
    lineHeight: 1.3,
    color: color.textSecondary,
  },
  tileDot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: 'currentColor' },
  dotNeutral: { color: color.neutral },
  dotAccent: { color: color.accent },
  dotPositive: { color: color.positive },
  dotWarning: { color: color.warning },
  dotDanger: { color: color.danger },
  tileValue: {
    marginBlockStart: 4,
    fontFamily: font.display,
    fontSize: 34,
    fontWeight: weight.regular,
    fontVariantNumeric: 'tabular-nums lining-nums',
    lineHeight: 1.1,
    color: color.textPrimary,
  },

  toolbar: {
    position: 'fixed',
    insetBlockEnd: space.xl,
    insetInlineStart: '50%',
    transform: 'translateX(-50%)',
    zIndex: layer.toolbar,
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    width: 'max-content',
    maxWidth: 'calc(100% - 24px)',
    paddingBlock: 9,
    paddingInlineStart: 18,
    paddingInlineEnd: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderStrong,
    borderRadius: 22,
    color: color.textPrimary,
    boxShadow: color.shadowLg,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    whiteSpace: 'nowrap',
  },
  toolbarShift: (offset: number | string) => ({
    insetInlineStart: `calc(50% + ${typeof offset === 'number' ? `${offset}px` : offset})`,
  }),
  separator: {
    width: 1,
    alignSelf: 'stretch',
    marginBlock: 2,
    backgroundColor: color.borderSubtle,
  },

  nav: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    minWidth: 0,
    gridArea: { '@media (max-width: 899px)': 'nav' },
    order: { '@media (max-width: 560px)': 3 },
    flexBasis: { '@media (max-width: 560px)': '100%' },
  },
  navTitle: {
    margin: 0,
    paddingInline: 10,
    paddingBlockEnd: 6,
    fontSize: typeScale.microSize,
    lineHeight: typeScale.microLine,
    letterSpacing: typeScale.microTracking,
    fontWeight: weight.regular,
    color: color.textSecondary,
  },
  item: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    minHeight: { default: 38, '@media (pointer: coarse)': 44 },
    margin: 0,
    paddingBlock: 0,
    paddingInline: 10,
    borderWidth: 0,
    borderRadius: radius.md,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    textAlign: 'start',
    textDecoration: 'none',
    cursor: 'pointer',
    backgroundColor: { default: 'transparent', ':hover': color.surfaceSecondary },
    color: { default: color.textSecondary, ':hover': color.textPrimary },
    fontWeight: weight.regular,
    '@media (max-width: 899px)': { width: 'auto', flexShrink: 0 },
  },
  // The current page is a quiet fill and the primary text color, not the accent.
  itemActive: {
    backgroundColor: { default: color.surfaceQuiet, ':hover': color.surfaceQuiet },
    color: color.textPrimary,
    fontWeight: weight.semibold,
  },
  itemLabel: {
    flexGrow: 1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    '@media (max-width: 899px)': { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  },
  itemBadge: {
    fontSize: typeScale.captionSize,
    fontVariantNumeric: 'tabular-nums',
    color: color.textSecondary,
    fontWeight: weight.regular,
  },
})

type Gap = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl'
const gaps = {
  xs: styles.gapXs,
  sm: styles.gapSm,
  md: styles.gapMd,
  lg: styles.gapLg,
  xl: styles.gapXl,
  xxl: styles.gapXxl,
}

type Plain = Omit<ComponentProps<'div'>, 'className' | 'style'>

/**
 * Children one under the other.
 *
 * @experimental
 */
export function Stack({
  gap = 'md',
  children,
  ...rest
}: { gap?: Gap; children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.stack, gaps[gap])}>
      {children}
    </div>
  )
}

/**
 * Children side by side, wrapping onto the next line when they do not fit.
 *
 * @experimental
 */
export function Cluster({
  gap = 'sm',
  justify,
  children,
  ...rest
}: { gap?: Gap; justify?: 'between' | 'end'; children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.cluster, gaps[gap], justify && styles[justify])}>
      {children}
    </div>
  )
}

/**
 * Equal tiles that fill the row and wrap by width.
 *
 * @experimental
 */
export function Grid({
  minColumnWidth = 150,
  children,
  ...rest
}: { minColumnWidth?: number; children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.grid, styles.gridColumns(minColumnWidth))}>
      {children}
    </div>
  )
}

/** The panel's outer frame: the page background and its padding. */
export function Page({ children, ...rest }: { children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.page)}>
      {children}
    </div>
  )
}

/**
 * Inner padding for a `Card`.
 *
 * @experimental
 */
export function Padded({ children, ...rest }: { children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.padded)}>
      {children}
    </div>
  )
}

export function Logo({ src }: { src: string }) {
  const safe = safeUrl(src)
  if (!safe) return null
  return <img src={safe} alt="" {...stylex.props(styles.logo)} />
}

/** @experimental */
export type StatTileProps = {
  label: ReactNode
  value: ReactNode
  /** A 6px dot before the label, in the color of the status the tile counts. */
  tone?: 'neutral' | 'accent' | 'positive' | 'warning' | 'danger'
  /** Makes the tile a button, e.g. a filter. */
  onClick?: () => void
  /** For a tile that is a filter: whether it is the one in force. */
  selected?: boolean
}

const DOT = {
  neutral: styles.dotNeutral,
  accent: styles.dotAccent,
  positive: styles.dotPositive,
  warning: styles.dotWarning,
  danger: styles.dotDanger,
}

/**
 * A number and what it counts. With `onClick` it is a toggle button.
 *
 * @experimental
 */
export function StatTile({ label, value, tone, onClick, selected }: StatTileProps) {
  const content = (
    <>
      <span {...stylex.props(styles.tileLabel)}>
        {tone ? <span aria-hidden="true" {...stylex.props(styles.tileDot, DOT[tone])} /> : null}
        {label}
      </span>
      <span {...stylex.props(styles.tileValue)}>{value}</span>
    </>
  )
  if (!onClick) return <div {...stylex.props(styles.tile, shared.glassCard)}>{content}</div>
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected ?? false}
      {...stylex.props(
        styles.tile,
        shared.glassCard,
        styles.tileButton,
        shared.transition,
        shared.focusRing,
        selected && styles.tileSelected,
      )}
    >
      {content}
    </button>
  )
}

/** What a `Toolbar` with no `offset` of its own moves by. `AdminPanel` provides it. */
export const ToolbarOffsetContext = createContext<number | string | undefined>(undefined)

/** @experimental */
export type ToolbarProps = {
  /** Accessible name of the toolbar, e.g. "Bulk actions". */
  label: string
  /**
   * Moves the toolbar's center sideways from the middle of the viewport, e.g.
   * half the width of a sidebar, so it sits over the content. Inside
   * `AdminPanel` the default already does that.
   */
  offset?: number | string
  children: ReactNode
}

/**
 * A surface that floats at the bottom of the screen with actions for the
 * current selection. Mount it only while there is a selection.
 *
 * @experimental
 */
export function Toolbar({ label, offset, children }: ToolbarProps) {
  const inherited = useContext(ToolbarOffsetContext)
  const container = usePortalContainer()
  const insideRoot = useInsidePortalRoot()
  const shift = offset ?? inherited
  // Inside a ThemeRoot the portal node is set after the first commit. Return
  // nothing for that pass instead of rendering inline and then remounting into
  // the portal, which would throw away the children's state.
  if (insideRoot && !container) return null
  const toolbar = (
    <div
      role="toolbar"
      aria-label={label}
      {...stylex.props(
        styles.toolbar,
        shared.glassOverlay,
        shift !== undefined && styles.toolbarShift(shift),
      )}
    >
      {children}
    </div>
  )
  // A glass surface is the containing block of its fixed descendants, so a
  // toolbar inside a Card must leave it through the themed portal.
  return container ? createPortal(toolbar, container) : toolbar
}

/**
 * A thin vertical rule between groups of toolbar actions.
 *
 * @experimental
 */
export function ToolbarSeparator() {
  return <span role="separator" aria-orientation="vertical" {...stylex.props(styles.separator)} />
}

/** The sidebar's list of links, with an optional quiet section title. */
export function SidebarNav({
  title,
  'aria-label': ariaLabel,
  children,
}: {
  title?: ReactNode
  'aria-label'?: string
  children: ReactNode
}) {
  return (
    <nav aria-label={ariaLabel} {...stylex.props(styles.nav)}>
      {title ? <p {...stylex.props(styles.navTitle)}>{title}</p> : null}
      {children}
    </nav>
  )
}

export type SidebarItemProps = {
  label: ReactNode
  icon?: IconSource
  /** A count or short text on the right. */
  badge?: ReactNode
  /** The current page: `aria-current="page"`, a quiet fill and the primary text color. */
  active?: boolean
  /** With `href` the item is a link; without it, a button. */
  href?: string
  onClick?: () => void
}

export function SidebarItem({ label, icon, badge, active, href, onClick }: SidebarItemProps) {
  const ref = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null)
  const setRef = (node: HTMLButtonElement | HTMLAnchorElement | null) => {
    ref.current = node
  }
  const reveal = (node: HTMLElement | null) => {
    node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  useEffect(() => {
    if (active) reveal(ref.current)
  }, [active])
  const props = stylex.props(
    styles.item,
    shared.transition,
    shared.focusRing,
    active && styles.itemActive,
  )
  const content = (
    <>
      {icon ? <Icon name={icon} size={16} /> : null}
      <span {...stylex.props(styles.itemLabel)}>{label}</span>
      {badge !== undefined && badge !== null ? (
        <span {...stylex.props(styles.itemBadge)}>{badge}</span>
      ) : null}
    </>
  )
  if (href !== undefined && isSafeUrl(href)) {
    return (
      <a
        ref={setRef}
        href={href}
        onClick={onClick}
        onFocus={(event) => reveal(event.currentTarget)}
        aria-current={active ? 'page' : undefined}
        {...props}
      >
        {content}
      </a>
    )
  }
  return (
    <button
      ref={setRef}
      type="button"
      onClick={onClick}
      onFocus={(event) => reveal(event.currentTarget)}
      aria-current={active ? 'page' : undefined}
      {...props}
    >
      {content}
    </button>
  )
}
