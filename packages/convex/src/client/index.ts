/**
 * The host side of the component: a store over its two functions, to give to
 * `convexHost`. The add-ons, their routes and their admin checks stay in the
 * host's code, exactly as with `niway-admin-kit/adapters/convex`.
 *
 * @experimental
 */
import type { StorePort } from 'niway-admin-kit'
import {
  type ConvexBridgeStoreOptions,
  createConvexBridgeStore,
} from 'niway-admin-kit/adapters/convex'
import type { ComponentApi } from '../component/_generated/component.js'

export {
  ADMIN_ROLE_MODEL,
  type AdminRoleRow,
  type AdminRolesService,
  type ListAdminRolesOptions,
  type SetAdminRoleInput,
  type WithAdminRolesOptions,
  createAdminRoles,
  withAdminRoles,
} from 'niway-admin-kit'
export {
  type ConvexKitCtx,
  convexHost,
  convexIdentity,
  createConvexHttpHandler,
  mountConvexHttpRoutes,
} from 'niway-admin-kit/adapters/convex'

/** What `components.adminKit` is in the host's `convex/_generated/api`. @experimental */
export type AdminKitComponent<Name extends string | undefined = string | undefined> =
  ComponentApi<Name>

/** @experimental */
export type ConvexComponentStoreOptions<Ctx> = Omit<
  ConvexBridgeStoreOptions<
    Ctx,
    AdminKitComponent['store']['read'],
    AdminKitComponent['store']['write']
  >,
  'refs'
>

/**
 * The store port over the installed component, for the context of an
 * `httpAction`:
 *
 *   const store = createConvexComponentStore(components.adminKit)
 *
 * The component's functions check no caller. Use this store from
 * `mountConvexHttpRoutes`, or from code that has checked the caller is an admin.
 *
 * @experimental
 */
export function createConvexComponentStore<Ctx>(
  component: AdminKitComponent,
  options?: ConvexComponentStoreOptions<Ctx>,
): StorePort<Ctx> {
  return createConvexBridgeStore<
    Ctx,
    AdminKitComponent['store']['read'],
    AdminKitComponent['store']['write']
  >({ ...options, refs: { query: component.store.read, mutation: component.store.write } })
}
