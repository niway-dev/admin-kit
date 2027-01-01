import * as stylex from '@stylexjs/stylex'
import { useId, type ComponentProps, type ReactNode } from 'react'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { Heading, Skeleton } from './display'
import { safeUrl } from '../url'
import { shared } from './shared'

// The layout pieces of the admin panel: a sidebar and a main column that
// collapses to a top bar on narrow screens. They hold structure only; the
// content is the panel's.

const shellStyles = stylex.create({
  layout: {
    position: 'relative',
    isolation: 'isolate',
    display: 'flex',
    flexDirection: { default: 'row', '@media (max-width: 899px)': 'column' },
    minHeight: '100vh',
    backgroundColor: color.surfacePage,
    color: color.textPrimary,
    fontFamily: font.core,
  },
  sidebar: {
    boxSizing: 'border-box',
    display: {
      default: 'flex',
      '@media (max-width: 899px)': 'grid',
      '@media (max-width: 560px)': 'flex',
    },
    flexDirection: {
      default: 'column',
      '@media (max-width: 560px)': 'row',
    },
    flexWrap: { '@media (max-width: 560px)': 'wrap' },
    justifyContent: { '@media (max-width: 560px)': 'space-between' },
    gridTemplateColumns: { '@media (max-width: 899px)': 'minmax(0, 1fr) auto' },
    gridTemplateAreas: { '@media (max-width: 899px)': '"brand foot" "nav nav"' },
    alignItems: { default: 'stretch', '@media (max-width: 899px)': 'center' },
    rowGap: { default: space.xl, '@media (max-width: 899px)': 8 },
    columnGap: { default: space.xl, '@media (max-width: 899px)': 14 },
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    width: { default: 248, '@media (max-width: 899px)': 'auto' },
    height: { default: 'calc(100vh - 24px)', '@media (max-width: 899px)': 'auto' },
    position: { default: 'sticky', '@media (max-width: 899px)': 'relative' },
    top: { default: 12, '@media (max-width: 899px)': 0 },
    marginBlock: { default: 12, '@media (max-width: 899px)': 10 },
    marginInlineStart: { default: 12, '@media (max-width: 899px)': 10 },
    marginInlineEnd: { default: 0, '@media (max-width: 899px)': 10 },
    paddingBlockStart: { default: 18, '@media (max-width: 899px)': 10 },
    paddingBlockEnd: { default: 12, '@media (max-width: 899px)': 10 },
    paddingInline: { default: 12, '@media (max-width: 899px)': 12 },
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: { default: radius.xl, '@media (max-width: 899px)': 20 },
    boxShadow: color.shadowXs,
  },
  backdrop: {
    position: 'absolute',
    inset: 0,
    overflow: 'clip',
    pointerEvents: 'none',
    zIndex: -1,
  },
  backdropSticky: {
    position: 'sticky',
    top: 0,
    height: '100vh',
  },
  ridge: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible',
    transform: {
      default: null,
      '@media (min-width: 561px) and (max-width: 899px)': 'translateX(44%)',
      '@media (max-width: 560px)': 'translateX(82%)',
    },
  },
  spacer: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    '@media (max-width: 899px)': { display: 'none' },
  },
  main: {
    boxSizing: 'border-box',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    paddingBlockStart: { default: 36, '@media (max-width: 899px)': 18 },
    paddingBlockEnd: 140,
    paddingInline: { default: 24, '@media (max-width: 899px)': 16 },
  },
  content: {
    display: 'grid',
    gap: 22,
    maxWidth: 1160,
    marginInline: 'auto',
    minWidth: 0,
  },

  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    paddingBlock: 0,
    paddingInline: 6,
    minWidth: 0,
    gridArea: { '@media (max-width: 899px)': 'brand' },
    order: { '@media (max-width: 560px)': 1 },
  },
  brandTile: {
    display: 'grid',
    placeItems: 'center',
    width: 34,
    height: 34,
    flexShrink: 0,
    borderRadius: 10,
    backgroundColor: color.surfaceInverse,
    color: color.textInverse,
    fontFamily: font.display,
    fontWeight: weight.regular,
    fontSize: 20,
    lineHeight: 1,
  },
  brandLogo: {
    width: 34,
    height: 34,
    flexShrink: 0,
    objectFit: 'contain',
    borderRadius: 10,
  },
  brandText: { display: 'grid', gap: 1, minWidth: 0 },
  brandName: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: typeScale.bodySmSize,
    fontWeight: weight.semibold,
    lineHeight: 1.25,
  },
  brandCaption: {
    fontSize: typeScale.captionSize,
    color: color.textSecondary,
    lineHeight: 1.2,
  },

  navRow: {
    display: 'flex',
    flexWrap: { default: 'wrap', '@media (max-width: 899px)': 'nowrap' },
    gap: space.xs,
    minWidth: 0,
    overflowX: { default: null, '@media (max-width: 899px)': 'auto' },
  },
  navCell: {
    minWidth: { default: 130, '@media (max-width: 899px)': 0 },
    flexShrink: { default: 1, '@media (max-width: 899px)': 0 },
  },

  footer: {
    display: { default: 'grid', '@media (max-width: 899px)': 'flex' },
    alignItems: 'center',
    // In the top bar this is a flex item: it must not grow past the bar to fit a long email.
    minWidth: 0,
    maxWidth: '100%',
    gap: space.sm,
    gridArea: { '@media (max-width: 899px)': 'foot' },
    order: { '@media (max-width: 560px)': 2 },
    paddingBlockStart: { default: 14, '@media (max-width: 899px)': 0 },
    paddingBlockEnd: 0,
    paddingInline: { default: space.sm, '@media (max-width: 899px)': 0 },
    borderBlockStartWidth: { default: 1, '@media (max-width: 899px)': 0 },
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
  },
  userName: { fontSize: typeScale.bodySmSize, fontWeight: weight.semibold, lineHeight: 1.35 },
  userEmail: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: font.mono,
    fontSize: typeScale.microSize,
    lineHeight: 1.35,
    color: color.textSecondary,
  },
  userBlock: { display: 'grid', gap: 2, minWidth: 0 },
  // The ghost button's own padding is 12px; pull it back so its text lines up.
  backSlot: {
    display: 'flex',
    justifyContent: 'flex-start',
    marginInlineStart: { default: -12, '@media (max-width: 899px)': 0 },
  },

  header: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    rowGap: 12,
    columnGap: 20,
  },
  headerText: { display: 'grid', gap: 6, minWidth: 0 },
  meta: { fontSize: typeScale.bodySmSize, color: color.textSecondary, lineHeight: 1.4 },

  filters: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  filterField: (width: number) => ({
    width: { default: width, '@media (max-width: 560px)': '100%' },
    maxWidth: '100%',
    minWidth: 0,
  }),
  filterSpacer: {
    flexGrow: 1,
    '@media (max-width: 560px)': { flexGrow: 0, flexBasis: '100%', height: 0 },
  },
  filterText: { fontSize: typeScale.captionSize, color: color.textSecondary },

  tiles: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: space.md,
  },
  tilesWide: { gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' },

  fieldRow: {
    display: 'grid',
    gridTemplateColumns: {
      default: '128px minmax(0, 1fr)',
      '@media (max-width: 560px)': '104px minmax(0, 1fr)',
    },
    gap: 12,
    paddingBlock: 11,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
    fontSize: typeScale.bodySmSize,
  },
  fieldLabel: { color: color.textSecondary },
  fieldValue: { overflowWrap: 'anywhere', minWidth: 0 },
  fieldValueMono: {
    fontFamily: font.mono,
    fontSize: typeScale.captionSize,
    fontVariantNumeric: 'tabular-nums',
  },

  listRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: 10,
    paddingBlock: 12,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
  },
  listRowMain: {
    display: 'grid',
    gap: space.s3,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflowWrap: 'anywhere',
  },
  errorText: {
    color: color.dangerText,
    fontFamily: font.mono,
    fontSize: typeScale.microSize,
    fontVariantNumeric: 'tabular-nums',
    overflowWrap: 'anywhere',
  },

  screen: {
    position: 'relative',
    isolation: 'isolate',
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
    paddingBlock: space.xl,
    paddingInline: space.xl,
  },
  screenInner: {
    display: 'grid',
    gap: 0,
    justifyItems: 'center',
    width: '100%',
    maxWidth: 480,
    textAlign: 'center',
  },
  code: {
    boxSizing: 'border-box',
    width: '100%',
    margin: 0,
    paddingBlock: 16,
    paddingInline: 18,
    overflowX: 'auto',
    textAlign: 'start',
    fontFamily: font.mono,
    fontSize: 14.5,
    fontWeight: weight.regular,
    lineHeight: 1.6,
    color: color.textPrimary,
    backgroundColor: color.surfaceSecondary,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: 14,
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
  buttonRow: { display: 'flex', flexWrap: 'wrap', gap: 10 },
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
    fontSize: typeScale.microSize,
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
  cardSub: { fontSize: typeScale.captionSize, color: color.textSecondary, lineHeight: 1.3 },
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

/** The ridge drawing behind the panel: one viewport high, sticky, clipped to the panel. */
function Backdrop() {
  const id = useId().replace(/:/g, '')
  const g0 = `${id}-g0`
  const g1 = `${id}-g1`
  const g2 = `${id}-g2`
  return (
    <div aria-hidden="true" {...stylex.props(shellStyles.backdrop)}>
      <div {...stylex.props(shellStyles.backdropSticky)}>
        <svg
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMaxYMid slice"
          {...stylex.props(shellStyles.ridge)}
        >
          <defs>
            <linearGradient
              id={g0}
              gradientUnits="userSpaceOnUse"
              x1="1040"
              y1="430"
              x2="1560"
              y2="40"
            >
              <stop offset="0" stopColor={color.backdropA} />
              <stop offset=".35" stopColor={color.backdropB} />
              <stop offset="1" stopColor={color.backdropC} />
            </linearGradient>
            <linearGradient id={g1} x1="1" y1="0" x2="0" y2=".6">
              <stop offset="0" stopColor={color.backdropD} />
              <stop offset=".45" stopColor={color.backdropE} />
              <stop offset="1" stopColor={color.backdropF} />
            </linearGradient>
            <linearGradient id={g2} x1="1" y1="0" x2=".1" y2=".5">
              <stop offset="0" stopColor={color.backdropG} />
              <stop offset=".6" stopColor={color.backdropH} />
              <stop offset="1" stopColor={color.backdropI} />
            </linearGradient>
          </defs>
          <rect width="1440" height="900" fill={`url(#${g0})`} />
          <path
            d="M-20 -20H690C790 60 910 90 990 200C1070 310 1080 430 1170 540C1260 650 1330 760 1480 800V930H-20Z"
            fill={`url(#${g1})`}
          />
          <path
            d="M-20 90C410 130 520 220 660 260C810 300 890 400 970 530C1050 660 1170 790 1350 930H-20Z"
            fill={`url(#${g2})`}
          />
        </svg>
      </div>
    </div>
  )
}

/** Sidebar and main column side by side; stacked below ~900px. */
export function PanelLayout({ children, ...rest }: { children: ReactNode } & ShellDivProps) {
  return (
    <div {...rest} {...stylex.props(shellStyles.layout)}>
      <Backdrop />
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
    <aside {...rest} {...stylex.props(shellStyles.sidebar, shared.glassCard)}>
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

/**
 * The row of selectable tiles above a table. `wide` suits longer labels.
 *
 * @experimental
 */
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
      <Backdrop />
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
    <PanelLayout aria-busy="true" aria-label={label} role="status">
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
              <div key={n} {...stylex.props(shellStyles.skelTile, shared.glassCard)}>
                <Skeleton height={10} width={56} />
                <Skeleton height={22} width={48} />
              </div>
            ))}
          </div>
          <div {...stylex.props(shellStyles.row8)}>
            <Skeleton height={34} width={280} />
            <Skeleton height={34} width={140} />
          </div>
          <div {...stylex.props(shellStyles.skelRows, shared.glassCard)}>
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
    </PanelLayout>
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
 * One row of a drawer's list: content on the left, an action on the right.
 * Render several inside an element with `role="list"`.
 */
export function ListRow({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="listitem" {...stylex.props(shellStyles.listRow)}>
      <div {...stylex.props(shellStyles.listRowMain)}>{children}</div>
      {action}
    </div>
  )
}

/** Monospace data in the danger tone, such as a failed hook's error. */
export function ErrorText({ children }: { children: ReactNode }) {
  return <span {...stylex.props(shellStyles.errorText)}>{children}</span>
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
      {...stylex.props(shellStyles.tableSkeleton, shared.glassCard)}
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
        shared.glassCard,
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
