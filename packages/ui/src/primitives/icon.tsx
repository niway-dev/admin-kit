import * as stylex from '@stylexjs/stylex'
import type { ReactNode } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Clock,
  CloudOff,
  Code,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  FlaskConical,
  Inbox,
  Info,
  KeyRound,
  ListOrdered,
  LoaderCircle,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Minus,
  Moon,
  NotebookPen,
  Package,
  Plus,
  RefreshCw,
  Search,
  SearchX,
  Send,
  Shield,
  ShieldOff,
  Sparkles,
  Sun,
  Trash2,
  TriangleAlert,
  UserCheck,
  UserX,
  Users,
  X,
  Zap,
} from 'lucide-react'

/**
 * The icons the panel can show by name. A fixed list keeps the published bundle
 * small: only these Lucide icons are bundled. Anything else can still be passed
 * as a component (`icon={Rocket}`), and a host that imports one pays for it.
 */
// Typed through this helper so the emitted declarations list the names against
// `IconComponent`, not against the types of `lucide-react`.
const iconSet = <Name extends string>(icons: Record<Name, IconComponent>) => icons

const ICONS = iconSet({
  'arrow-down': ArrowDown,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-up-down': ArrowUpDown,
  ban: Ban,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevron-up': ChevronUp,
  'circle-alert': CircleAlert,
  'circle-check': CircleCheck,
  clock: Clock,
  'cloud-off': CloudOff,
  code: Code,
  copy: Copy,
  download: Download,
  ellipsis: Ellipsis,
  'external-link': ExternalLink,
  eye: Eye,
  'flask-conical': FlaskConical,
  inbox: Inbox,
  info: Info,
  'key-round': KeyRound,
  'list-ordered': ListOrdered,
  'loader-circle': LoaderCircle,
  lock: Lock,
  'log-out': LogOut,
  mail: Mail,
  megaphone: Megaphone,
  minus: Minus,
  moon: Moon,
  'notebook-pen': NotebookPen,
  package: Package,
  plus: Plus,
  'refresh-cw': RefreshCw,
  search: Search,
  'search-x': SearchX,
  send: Send,
  shield: Shield,
  'shield-off': ShieldOff,
  sparkles: Sparkles,
  sun: Sun,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
  'user-check': UserCheck,
  'user-x': UserX,
  users: Users,
  x: X,
  zap: Zap,
})

/** @experimental */
export type IconName = keyof typeof ICONS

/**
 * The props `Icon` passes to a component icon. A local structural type, so
 * the published declarations never depend on a particular icon package.
 */
export type IconComponent = (props: {
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
  focusable?: boolean | 'true' | 'false'
  size?: IconSize | number
  strokeWidth?: number
  color?: string
}) => ReactNode

/**
 * A name from the built-in set, or any component with the props `Icon` passes.
 *
 * @experimental
 */
export type IconSource = IconName | IconComponent

/** 12 in badges, 14 to 16 in buttons and dense UI, 16 in the sidebar, 20 in dialog marks. */
export type IconSize = 12 | 14 | 16 | 18 | 20

export const ICON_NAMES = Object.keys(ICONS) as readonly IconName[]

const rotate = stylex.keyframes({ to: { transform: 'rotate(360deg)' } })

const styles = stylex.create({
  icon: { display: 'block', flexShrink: 0 },
  spin: {
    animationName: rotate,
    animationDuration: '900ms',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
})

export type IconProps = {
  name: IconSource
  size?: IconSize
  /** Lucide's default is 2; the panel is a touch lighter. */
  strokeWidth?: number
  /** Rotates forever. Only for a loading indicator. */
  spin?: boolean
}

/** A Lucide icon in `currentColor`. Decorative: hidden from screen readers. */
export function Icon({ name, size = 16, strokeWidth = 1.75, spin }: IconProps) {
  const Component: IconComponent = typeof name === 'string' ? ICONS[name] : name
  return (
    <Component
      aria-hidden="true"
      focusable="false"
      size={size}
      strokeWidth={strokeWidth}
      color="currentColor"
      {...stylex.props(styles.icon, spin && styles.spin)}
    />
  )
}
