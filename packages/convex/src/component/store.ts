/**
 * The component's two functions: the kit's whole store.
 *
 * Security: inside a component, `query` and `mutation` are the boundary with the
 * parent app only. A browser or the public internet cannot call them; the host's
 * own functions can, and neither function checks who is asking. Reach them from
 * `mountConvexHttpRoutes` (an `httpAction` that runs the rate limit, captcha and
 * admin checks) or from server code that has checked the caller is an admin.
 * Never re-export them from a public host function.
 */
import { v } from 'convex/values'
import {
  type ConvexReadArgs,
  type ConvexWriteArgs,
  createConvexInternalStore,
} from 'niway-admin-kit/adapters/convex'
import { mutation, query } from './_generated/server.js'
import { COMPONENT_EXTRA_FIELDS, COMPONENT_MODELS } from './models.js'

const kit = createConvexInternalStore({
  models: COMPONENT_MODELS,
  extraFields: COMPONENT_EXTRA_FIELDS,
})

/** `findOne`, `findMany` and `count`. */
export const read = query({
  args: {
    op: v.string(),
    model: v.string(),
    where: v.optional(v.any()),
    query: v.optional(v.any()),
  },
  handler: (ctx, args) => kit.query(ctx, args as ConvexReadArgs),
})

/** `create`, `updateWhere` and `deleteWhere`, each one transaction. */
export const write = mutation({
  args: {
    op: v.string(),
    model: v.string(),
    where: v.optional(v.any()),
    data: v.optional(v.any()),
    patch: v.optional(v.any()),
  },
  handler: (ctx, args) => kit.mutation(ctx, args as ConvexWriteArgs),
})
