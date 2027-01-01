/**
 * Registers the component with `convex-test`:
 *
 *   import { register } from 'niway-admin-kit-convex/test'
 *   const t = convexTest(schema, modules)
 *   register(t)
 */
import type { TestConvex } from 'convex-test'
import type { GenericSchema, SchemaDefinition } from 'convex/server'
import schema from './component/schema.js'

// Every module `convex-test` can be asked for, listed by hand: `import.meta.glob`
// is a Vite transform, which Vitest does not apply to a built dependency. A new
// component module with functions goes here too.
const modules = {
  './component/_generated/api.js': () => import('./component/_generated/api.js'),
  './component/_generated/server.js': () => import('./component/_generated/server.js'),
  './component/store.js': () => import('./component/store.js'),
}

/** `name` is the one the app installs the component under. */
export function register(
  t: TestConvex<SchemaDefinition<GenericSchema, boolean>>,
  name = 'adminKit',
) {
  t.registerComponent(name, schema, modules)
}

export { modules, schema }
export default { register, schema, modules }
