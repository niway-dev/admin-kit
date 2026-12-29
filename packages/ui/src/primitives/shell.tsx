import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { Heading, Skeleton } from './display'
import { safeUrl } from '../url'
import { shared } from './shared'

// The layout pieces of the admin panel: a sidebar and a main column that
// collapses to a top bar on narrow screens. They hold structure only; the
// content is the panel's.

const shellStyles = stylex.create({
  layout: {
    display: 'flex',
    flexDirection: { default: 'row', '@media (max-width: 899px)': 'column' },
    minHeight: '100vh',
    backgroundColor: color.surfacePage,
    color: color.textPrimary,
    fontFamily: font.core,
  },
  sidebar: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: { default: 'column', '@media (max-width: 899px)': 'row' },
    flexWrap: { default: 'nowrap', '@media (max-width: 899px)': 'wrap' },
    alignItems: { default: 'stretch', '@media (max-width: 899px)': 'center' },
    gap: { default: space.xl, '@media (max-width: 899px)': space.md },
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    width: { default: 232, '@media (max-width: 899px)': '100%' },
    height: { default: '100vh', '@media (max-width: 899px)': 'auto' },
    position: { default: 'sticky', '@media (max-width: 899px)': 'static' },
    top: 0,
    paddingBlock: { default: space.lg, '@media (max-width: 899px)': space.md },
    paddingInline: { default: space.md, '@media (max-width: 899px)': space.lg },
    borderInlineEndWidth: { default: 1, '@media (max-width: 899px)': 0 },
    borderBlockEndWidth: { default: 0, '@media (max-width: 899px)': 1 },
    // Only the two edges above: an all-sides style would give the others the
    // browser's 3px default width on a host with no CSS reset.
    borderInlineEndStyle: 'solid',
    borderBlockEndStyle: 'solid',
    borderInlineEndColor: color.borderSubtle,
    borderBlockEndColor: color.borderSubtle,
  },
  spacer: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  main: {
    boxSizing: 'border-box',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    paddingBlockStart: { default: 36, '@media (max-width: 640px)': space.xl },
    paddingBlockEnd: 140,
    paddingInline: { default: 40, '@media (max-width: 640px)': space.lg },
  },
  content: {
    display: 'grid',
    gap: space.xl,
    maxWidth: 1120,
    marginInline: 'auto',
    minWidth: 0,
  },

  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    paddingBlockStart: { default: space.xs, '@media (max-width: 899px)': 0 },
    paddingInline: { default: space.sm, '@media (max-width: 899px)': 0 },
    minWidth: 0,
  },
  brandTile: {
    display: 'grid',
    placeItems: 'center',
    width: 28,
    height: 28,
    flexShrink: 0,
    borderRadius: radius.md,
    backgroundColor: color.surfaceInverse,
    color: color.textInverse,
    fontWeight: weight.semibold,
    fontSize: typeScale.captionSize,
  },
  brandLogo: {
    width: 28,
    height: 28,
    flexShrink: 0,
    objectFit: 'contain',
    borderRadius: radius.md,
  },
  brandText: { display: 'grid', gap: 1, minWidth: 0 },
  brandName: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: typeScale.bodySmSize,
    fontWeight: weight.semibold,
    letterSpacing: '-0.01em',
    lineHeight: 1.3,
  },
  brandCaption: { fontSize: 12, color: color.textSecondary, lineHeight: 1.3 },

  navRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: space.xs,
    minWidth: 0,
  },
  navCell: { minWidth: 130 },

  footer: {
    display: 'grid',
    // In the top bar this is a flex item: it must not grow past the bar to fit a long email.
    minWidth: 0,
    maxWidth: '100%',
    gap: space.sm,
    paddingBlockStart: { default: space.md, '@media (max-width: 899px)': 0 },
    paddingBlockEnd: space.xs,
    paddingInline: { default: space.sm, '@media (max-width: 899px)': 0 },
    borderBlockStartWidth: { default: 1, '@media (max-width: 899px)': 0 },
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
  },
  userName: { fontSize: typeScale.captionSize, fontWeight: weight.medium, lineHeight: 1.4 },
  userEmail: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    fontFamily: font.mono,
    fontSize: 12,
    lineHeight: 1.4,
    color: color.textSecondary,
  },
  userBlock: { display: 'grid', gap: 2, minWidth: 0 },
  // The ghost button's own padding is 10px; pull it back so its text lines up.
  backSlot: { display: 'flex', justifyContent: 'flex-start', marginInlineStart: -10 },

  header: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.lg,
  },
  headerText: { display: 'grid', gap: space.xs, minWidth: 0 },
  meta: { fontSize: typeScale.captionSize, color: color.textSecondary, lineHeight: 1.4 },

  filters: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  filterField: (width: number) => ({ width, maxWidth: '100%', minWidth: 0 }),
  filterSpacer: { flexGrow: 1 },
  filterText: { fontSize: typeScale.captionSize, color: color.textSecondary },

  tiles: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: space.md,
  },
  tilesWide: { gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' },

  fieldRow: {
    display: 'grid',
    gridTemplateColumns: {
      default: '120px minmax(0, 1fr)',
      '@media (max-width: 640px)': '96px minmax(0, 1fr)',
    },
    gap: space.md,
    paddingBlock: 10,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
    fontSize: typeScale.bodySmSize,
  },
  fieldLabel: { color: color.textSecondary, fontSize: typeScale.captionSize },
  fieldValue: { wordBreak: 'break-word', minWidth: 0 },
  fieldValueMono: {
    fontFamily: font.mono,
    fontSize: typeScale.captionSize,
    fontVariantNumeric: 'tabular-nums',
  },

  screen: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: '100vh',
    backgroundColor: color.surfacePage,
    color: color.textPrimary,
    fontFamily: font.core,
  },
  screenHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    paddingBlock: space.lg,
    paddingInline: space.xl,
    borderBlockEndWidth: 1,
    borderBlockEndStyle: 'solid',
    borderBlockEndColor: color.borderSubtle,
  },
  screenBody: {
    flexGrow: 1,
    display: 'grid',
    placeItems: 'center',
    paddingBlock: 48,
    paddingInline: space.xl,
  },
  screenInner: {
    display: 'grid',
    gap: space.s7,
    justifyItems: 'center',
    width: '100%',
    maxWidth: 440,
    textAlign: 'center',
  },
  code: {
    boxSizing: 'border-box',
    width: '100%',
    margin: 0,
    paddingBlock: 14,
    paddingInline: space.lg,
    overflowX: 'auto',
    textAlign: 'start',
    fontFamily: font.mono,
    fontSize: typeScale.captionSize,
    lineHeight: 1.6,
    color: color.textPrimary,
    backgroundColor: color.surfaceSecondary,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.md,
  },

  skelTile: {
    display: 'grid',
    gap: 10,
    alignContent: 'start',
    boxSizing: 'border-box',
    height: 84,
    padding: space.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    backgroundColor: color.surfaceCard,
  },
  skelRows: {
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
  },
  skelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.xl,
    height: 48,
    paddingInline: space.lg,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
  },
  rowActions: { display: 'flex', justifyContent: 'flex-end', gap: 2 },
  drawerBody: { display: 'grid', gap: space.xl },
  buttonRow: { display: 'flex', flexWrap: 'wrap', gap: space.sm },
  count: {
    fontFamily: font.mono,
    fontSize: typeScale.bodySmSize,
    fontWeight: weight.medium,
    fontVariantNumeric: 'tabular-nums',
  },
  countLabel: { color: color.textSecondary, marginInlineEnd: space.sm },
  tableSkeleton: {
    display: 'grid',
    gap: space.lg,
    padding: space.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    backgroundColor: color.surfaceCard,
  },
  userCell: { display: 'grid', gap: 1, minWidth: 0 },
  userCellName: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontWeight: weight.medium,
  },
  userCellEmail: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: font.mono,
    fontSize: 12,
    color: color.textSecondary,
  },
  truncate: (maxWidth: number) => ({
    display: 'block',
    maxWidth,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }),
  card: {
    boxSizing: 'border-box',
    display: 'grid',
    gap: space.sm,
    width: '100%',
    margin: 0,
    paddingBlock: 14,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.borderSubtle, ':hover': color.borderStrong },
    borderRadius: radius.lg,
    backgroundColor: color.surfaceCard,
    boxShadow: color.shadowXs,
    color: color.textPrimary,
    fontFamily: font.core,
    textAlign: 'start',
    cursor: 'pointer',
  },
  cardSelected: {
    borderColor: { default: color.textPrimary, ':hover': color.textPrimary },
    boxShadow: `0 0 0 1px ${color.textPrimary}`,
  },
  cardTitle: {
    fontSize: typeScale.captionSize,
    fontWeight: weight.medium,
    lineHeight: 1.3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  cardTitleMono: { fontFamily: font.mono },
  cardSub: { fontSize: 12, color: color.textSecondary, lineHeight: 1.3 },
  formStack: {
    display: 'grid',
    gap: space.md,
    margin: 0,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },
  gap8: { display: 'grid', gap: space.sm },
  row8: { display: 'flex', gap: space.sm },
})

type ShellDivProps = Omit<ComponentProps<'div'>, 'className' | 'style'>

/** Sidebar and main column side by side; stacked below ~900px. */
export function PanelLayout({ children, ...rest }: { children: ReactNode } & ShellDivProps) {
  return (
    <div {...rest} {...stylex.props(shellStyles.layout)}>
      {children}
    </div>
  )
}

/** The 232px sticky sidebar. Below ~900px it becomes a top bar. */
export function PanelSidebar({
  children,
  ...rest
}: { children: ReactNode } & Omit<ComponentProps<'aside'>, 'className' | 'style'>) {
  return (
    <aside {...rest} {...stylex.props(shellStyles.sidebar)}>
      {children}
    </aside>
  )
}

/** Pushes what follows to the bottom of the sidebar. */
export function PanelSpacer() {
  return <div aria-hidden="true" {...stylex.props(shellStyles.spacer)} />
}

/** The scrolling column next to the sidebar. */
export function PanelMain({
  children,
  ...rest
}: { children: ReactNode } & Omit<ComponentProps<'main'>, 'className' | 'style'>) {
  return (
    <main {...rest} {...stylex.props(shellStyles.main)}>
      {children}
    </main>
  )
}

/**
 * The content column of a section: at most 1120px wide, centered.
 *
 * @experimental
 */
export function PanelContent({ children, ...rest }: { children: ReactNode } & ShellDivProps) {
  return (
    <div {...rest} {...stylex.props(shellStyles.content)}>
      {children}
    </div>
  )
}

/** The app mark: a logo image, or the app's initial in a dark tile. */
export function Brand({
  name,
  logoUrl,
  caption,
}: {
  name: string
  logoUrl?: string
  /** A quiet second line under the name. */
  caption?: ReactNode
}) {
  return (
    <div {...stylex.props(shellStyles.brand)}>
      {safeUrl(logoUrl) ? (
        <img src={safeUrl(logoUrl)} alt="" {...stylex.props(shellStyles.brandLogo)} />
      ) : (
        <div aria-hidden="true" {...stylex.props(shellStyles.brandTile)}>
          {name.charAt(0).toUpperCase()}
        </div>
      )}
      <div {...stylex.props(shellStyles.brandText)}>
        <span {...stylex.props(shellStyles.brandName)}>{name}</span>
        {caption ? <span {...stylex.props(shellStyles.brandCaption)}>{caption}</span> : null}
      </div>
    </div>
  )
}

/** The sidebar links laid out in a row, for the top bar of a narrow screen. */
export function SidebarNavRow({ children, ...rest }: { children: ReactNode } & ShellDivProps) {
  return (
    <div {...rest} {...stylex.props(shellStyles.navRow)}>
      {children}
    </div>
  )
}

export function SidebarNavCell({ children }: { children: ReactNode }) {
  return <div {...stylex.props(shellStyles.navCell)}>{children}</div>
}

/** The bottom of the sidebar: who is signed in and the way back to the app. */
export function SidebarFooter({ children }: { children: ReactNode }) {
  return <div {...stylex.props(shellStyles.footer)}>{children}</div>
}

export function SidebarUser({ name, email }: { name?: string; email: string }) {
  return (
    <div {...stylex.props(shellStyles.userBlock)}>
      {name ? <span {...stylex.props(shellStyles.userName)}>{name}</span> : null}
      <span {...stylex.props(shellStyles.userEmail)}>{email}</span>
    </div>
  )
}

export function SidebarBackSlot({ children }: { children: ReactNode }) {
  return <div {...stylex.props(shellStyles.backSlot)}>{children}</div>
}

/**
 * A section's title, a quiet meta line and the actions on the right.
 *
 * @experimental
 */
export function SectionHeader({
  title,
  meta,
  actions,
}: {
  title: ReactNode
  meta?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div {...stylex.props(shellStyles.header)}>
      <div {...stylex.props(shellStyles.headerText)}>
        <Heading level={1}>{title}</Heading>
        {meta ? <div {...stylex.props(shellStyles.meta)}>{meta}</div> : null}
      </div>
      {actions}
    </div>
  )
}

/**
 * Search and filters on one wrapping line.
 *
 * @experimental
 */
export function FilterBar({ children, ...rest }: { children: ReactNode } & ShellDivProps) {
  return (
    <div {...rest} {...stylex.props(shellStyles.filters)}>
      {children}
    </div>
  )
}

/**
 * A filter control of a fixed width that shrinks on a narrow screen.
 *
 * @experimental
 */
export function FilterField({ width, children }: { width: number; children: ReactNode }) {
  return <div {...stylex.props(shellStyles.filterField(width))}>{children}</div>
}

/** @experimental */
export function FilterSpacer() {
  return <div aria-hidden="true" {...stylex.props(shellStyles.filterSpacer)} />
}

/** @experimental */
export function FilterText({
  children,
  ...rest
}: { children: ReactNode } & Omit<ComponentProps<'span'>, 'className' | 'style'>) {
  return (
    <span {...rest} {...stylex.props(shellStyles.filterText)}>
      {children}
    </span>
  )
}

/** The row of selectable tiles above a table. `wide` suits longer labels. */
export function TileRow({
  wide,
  children,
  ...rest
}: { wide?: boolean; children: ReactNode } & ShellDivProps) {
  return (
    <div {...rest} {...stylex.props(shellStyles.tiles, wide && shellStyles.tilesWide)}>
      {children}
    </div>
  )
}

/**
 * One label and value in a detail list, such as the drawer's.
 *
 * @experimental
 */
export function FieldRow({
  label,
  mono,
  children,
}: {
  label: ReactNode
  /** Emails, IDs and numbers. */
  mono?: boolean
  children: ReactNode
}) {
  return (
    <div {...stylex.props(shellStyles.fieldRow)}>
      <span {...stylex.props(shellStyles.fieldLabel)}>{label}</span>
      <span {...stylex.props(shellStyles.fieldValue, mono && shellStyles.fieldValueMono)}>
        {children}
      </span>
    </div>
  )
}

/** A full-screen state (loading, blocked, failed): a slim header over centered content. */
export function MessageScreen({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div {...stylex.props(shellStyles.screen)}>
      <div {...stylex.props(shellStyles.screenHeader)}>{header}</div>
      <div {...stylex.props(shellStyles.screenBody)}>
        <div {...stylex.props(shellStyles.screenInner)}>{children}</div>
      </div>
    </div>
  )
}

/**
 * A block of code in a quiet box.
 *
 * @experimental
 */
export function CodeBlock({ children }: { children: string }) {
  return (
    <pre {...stylex.props(shellStyles.code)}>
      <code>{children}</code>
    </pre>
  )
}

/** The panel's loading state: the sidebar, tiles and a table, as bars. */
export function PanelSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-label={label} role="status" {...stylex.props(shellStyles.layout)}>
      <PanelSidebar>
        <div {...stylex.props(shellStyles.gap8)}>
          <Skeleton height={28} width={120} />
          <Skeleton height={10} width={60} />
          <Skeleton height={32} />
          <Skeleton height={32} />
        </div>
      </PanelSidebar>
      <PanelMain>
        <PanelContent>
          <div {...stylex.props(shellStyles.gap8)}>
            <Skeleton height={28} width={160} />
            <Skeleton height={12} width={220} />
          </div>
          <div {...stylex.props(shellStyles.tiles)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} {...stylex.props(shellStyles.skelTile)}>
                <Skeleton height={10} width={56} />
                <Skeleton height={22} width={48} />
              </div>
            ))}
          </div>
          <div {...stylex.props(shellStyles.row8)}>
            <Skeleton height={34} width={280} />
            <Skeleton height={34} width={140} />
          </div>
          <div {...stylex.props(shellStyles.skelRows)}>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <div key={n} {...stylex.props(shellStyles.skelRow)}>
                <Skeleton height={16} width={16} />
                <Skeleton height={10} width={200} />
                <Skeleton height={18} width={72} />
                <Skeleton height={10} width={120} />
              </div>
            ))}
          </div>
        </PanelContent>
      </PanelMain>
    </div>
  )
}

/**
 * Icon buttons of one table row, pushed to the end of the cell.
 *
 * @experimental
 */
export function RowActions({ children }: { children: ReactNode }) {
  return <div {...stylex.props(shellStyles.rowActions)}>{children}</div>
}

/**
 * The stacked sections inside a drawer.
 *
 * @experimental
 */
export function DrawerBody({ children }: { children: ReactNode }) {
  return <div {...stylex.props(shellStyles.drawerBody)}>{children}</div>
}

/**
 * Buttons side by side that wrap on a narrow screen.
 *
 * @experimental
 */
export function ButtonRow({ children }: { children: ReactNode }) {
  return <div {...stylex.props(shellStyles.buttonRow)}>{children}</div>
}

/**
 * "3 selected": the count in mono, then its label.
 *
 * @experimental
 */
export function ToolbarCount({ count, label }: { count: number; label: string }) {
  return (
    <>
      <span {...stylex.props(shellStyles.count)}>{count}</span>
      <span {...stylex.props(shellStyles.countLabel)}>{label}</span>
    </>
  )
}

/**
 * Bars standing in for a table while it loads.
 *
 * @experimental
 */
export function TableSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      {...stylex.props(shellStyles.tableSkeleton)}
    >
      {[1, 2, 3, 4, 5, 6].map((n) => (
        <Skeleton key={n} height={16} />
      ))}
    </div>
  )
}

/**
 * A person: their name over their email in mono. Two lines, so use `tall` on the
 * cell. Neither line wraps.
 *
 * @experimental
 */
export function UserCell({ name, email }: { name: ReactNode; email: ReactNode }) {
  return (
    <div {...stylex.props(shellStyles.userCell)}>
      <span {...stylex.props(shellStyles.userCellName)}>{name}</span>
      <span {...stylex.props(shellStyles.userCellEmail)}>{email}</span>
    </div>
  )
}

/**
 * Cuts long text with an ellipsis at `maxWidth` px. Pass the full text as
 * `title` to show it on hover.
 *
 * @experimental
 */
export function Truncate({
  maxWidth,
  title,
  children,
}: {
  maxWidth: number
  title?: string
  children: ReactNode
}) {
  return (
    <span title={title} {...stylex.props(shellStyles.truncate(maxWidth))}>
      {children}
    </span>
  )
}

/** A selectable card with a title and one quiet line, e.g. one feature. */
export function SelectCard({
  title,
  subtitle,
  mono,
  selected,
  onClick,
}: {
  title: ReactNode
  subtitle?: ReactNode
  /** The title is a key: Geist Mono. */
  mono?: boolean
  selected?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected ?? false}
      {...stylex.props(
        shellStyles.card,
        shared.transition,
        shared.focusRing,
        selected && shellStyles.cardSelected,
      )}
    >
      <span {...stylex.props(shellStyles.cardTitle, mono && shellStyles.cardTitleMono)}>
        {title}
      </span>
      {subtitle ? <span {...stylex.props(shellStyles.cardSub)}>{subtitle}</span> : null}
    </button>
  )
}

/**
 * A form whose fields are stacked, e.g. inside a dialog.
 *
 * @experimental
 */
export function FormStack({
  children,
  ...rest
}: { children: ReactNode } & Omit<ComponentProps<'form'>, 'className' | 'style'>) {
  return (
    <form {...rest} {...stylex.props(shellStyles.formStack)}>
      {children}
    </form>
  )
}
