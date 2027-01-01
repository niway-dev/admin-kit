// What `niway-admin-kit/ui` publishes: a named list, never `export *`, so a new
// internal primitive is not public by accident. Everything here is
// experimental and supported only inside `AdminPanel`, which provides the theme,
// the portal container, the toasts and the locale.
import type { ComponentProps } from 'react'
import type { Card, Heading, Text } from './primitives/display'
import type { FieldProps, VisuallyHidden } from './primitives/input'
import type { Cluster, Grid, Padded, Stack } from './primitives/layout'
import type { Drawer } from './primitives/dialog'
import type {
  ButtonRow,
  CodeBlock,
  DrawerBody,
  FieldRow,
  FilterBar,
  FilterField,
  FilterText,
  FormStack,
  PanelContent,
  RowActions,
  SectionHeader,
  TableSkeleton,
  ToolbarCount,
  TileRow,
  Truncate,
  UserCell,
} from './primitives/shell'
import type { Table, TableCell, TableHeaderCell, TableRow } from './primitives/table'
import type { TabPanel } from './primitives/tabs'

// Tables
export {
  DataTable,
  type DataTableColumn,
  type DataTableProps,
  type DataTableSort,
} from './primitives/data-table'
export {
  Table,
  TableBody,
  type TableBodyProps,
  TableCell,
  TableHead,
  type TableHeadProps,
  TableHeaderCell,
  TablePagination,
  type TablePaginationProps,
  TableRow,
} from './primitives/table'
export { DrawerBody, RowActions, TableSkeleton, Truncate, UserCell } from './primitives/shell'
export { VisuallyHidden } from './primitives/input'

// Controls
export { Button, type ButtonProps } from './primitives/button'
export { IconButton, type IconButtonProps } from './primitives/icon-button'
export { FormField, Input, type InputProps } from './primitives/input'
export { Textarea, type TextareaProps } from './primitives/textarea'
export { Select, type SelectOption, type SelectProps } from './primitives/select'
export { Checkbox, type CheckboxProps } from './primitives/checkbox'
export { Switch, type SwitchProps } from './primitives/switch'
export { FormStack } from './primitives/shell'

// Display
export {
  Badge,
  type BadgeProps,
  type BadgeTone,
  Card,
  EmptyState,
  type EmptyStateProps,
  Heading,
  Text,
} from './primitives/display'
export { Padded } from './primitives/layout'
export { CodeBlock, FieldRow } from './primitives/shell'
export type { IconName, IconSource } from './primitives/icon'

// KPI tiles
export { StatTile, type StatTileProps } from './primitives/layout'
export { TileRow } from './primitives/shell'

// People and account lists
export { Avatar, type AvatarProps } from './primitives/avatar'
export { Meter, type MeterProps } from './primitives/meter'
export { CopyField, type CopyFieldProps } from './primitives/copy-field'
export {
  ActionBanner,
  type ActionBannerProps,
  EntityList,
  type EntityListProps,
  EntityRow,
  type EntityRowProps,
} from './primitives/entity-list'

// Navigation and overlays
export { ActionMenu, type ActionMenuItem, type ActionMenuProps } from './primitives/action-menu'
export { type TabItem, TabPanel, Tabs, type TabsProps } from './primitives/tabs'
export {
  ConfirmDialog,
  type ConfirmDialogProps,
  Dialog,
  type DialogProps,
  type DialogTone,
  Drawer,
} from './primitives/dialog'
export { Toolbar, type ToolbarProps, ToolbarSeparator } from './primitives/layout'
export { ToolbarCount } from './primitives/shell'

// Layout
export {
  ButtonRow,
  FilterBar,
  FilterField,
  FilterSpacer,
  FilterText,
  PanelContent,
  SectionHeader,
} from './primitives/shell'
export { Cluster, Grid, Stack } from './primitives/layout'

// Feedback
export { type ToastOptions, type ToastTone, useToast } from './primitives/toast'

// Prop types of the components that declare their props inline.

/** @experimental */
export type TableProps = ComponentProps<typeof Table>
/** @experimental */
export type TableRowProps = ComponentProps<typeof TableRow>
/** @experimental */
export type TableCellProps = ComponentProps<typeof TableCell>
/** @experimental */
export type TableHeaderCellProps = ComponentProps<typeof TableHeaderCell>
/** @experimental */
export type TableSkeletonProps = ComponentProps<typeof TableSkeleton>
/** @experimental */
export type VisuallyHiddenProps = ComponentProps<typeof VisuallyHidden>
/** @experimental */
export type TruncateProps = ComponentProps<typeof Truncate>
/** @experimental */
export type UserCellProps = ComponentProps<typeof UserCell>
/** @experimental */
export type RowActionsProps = ComponentProps<typeof RowActions>
/** @experimental */
export type DrawerBodyProps = ComponentProps<typeof DrawerBody>
/** @experimental */
export type FormFieldProps = FieldProps
/** @experimental */
export type FormStackProps = ComponentProps<typeof FormStack>
/** @experimental */
export type CardProps = ComponentProps<typeof Card>
/** @experimental */
export type PaddedProps = ComponentProps<typeof Padded>
/** @experimental */
export type HeadingProps = ComponentProps<typeof Heading>
/** @experimental */
export type TextProps = ComponentProps<typeof Text>
/** @experimental */
export type CodeBlockProps = ComponentProps<typeof CodeBlock>
/** @experimental */
export type FieldRowProps = ComponentProps<typeof FieldRow>
/** @experimental */
export type TabPanelProps = ComponentProps<typeof TabPanel>
/** @experimental */
export type DrawerProps = ComponentProps<typeof Drawer>
/** @experimental */
export type ToolbarCountProps = ComponentProps<typeof ToolbarCount>
/** @experimental */
export type PanelContentProps = ComponentProps<typeof PanelContent>
/** @experimental */
export type SectionHeaderProps = ComponentProps<typeof SectionHeader>
/** @experimental */
export type ButtonRowProps = ComponentProps<typeof ButtonRow>
/** @experimental */
export type FilterBarProps = ComponentProps<typeof FilterBar>
/** @experimental */
export type FilterFieldProps = ComponentProps<typeof FilterField>
/** @experimental */
export type FilterTextProps = ComponentProps<typeof FilterText>
/** @experimental */
export type StackProps = ComponentProps<typeof Stack>
/** @experimental */
export type ClusterProps = ComponentProps<typeof Cluster>
/** @experimental */
export type TileRowProps = ComponentProps<typeof TileRow>
/** @experimental */
export type GridProps = ComponentProps<typeof Grid>
