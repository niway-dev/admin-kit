import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'
import { defineConvexTables } from 'niway-admin-kit/adapters/convex'
import { COMPONENT_EXTRA_FIELDS, COMPONENT_MODELS } from './models.js'

export default defineSchema(
  defineConvexTables(COMPONENT_MODELS, { defineTable, v }, undefined, {
    extraFields: COMPONENT_EXTRA_FIELDS,
  }),
)
