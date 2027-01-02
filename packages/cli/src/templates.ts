import { posix } from 'node:path'
import { CONVEX_BASE_PATH, type ConvexAddon } from './addons'
import type { Framework } from './types'

export type Scaffold = { file: string; content: string }

/** `./x` or `../x` from the file `from` to the module `to` (no extension). */
export function importPath(from: string, to: string): string {
  const relative = posix.relative(posix.dirname(from), to.replace(/\.[a-z]+$/, ''))
  return relative.startsWith('.') ? relative : `./${relative}`
}

const join = (...parts: string[]) => posix.join(...parts.filter(Boolean))

/** The shared browser client the panel and the example form use. */
export function adminClientFile(srcDir: string): Scaffold {
  return {
    file: join(srcDir, 'lib', 'admin-client.ts'),
    content: `import { createAdminKitClient } from 'niway-admin-kit/client'

// Same origin as the app, so no baseURL: requests go to /api/auth/*.
export const adminClient = createAdminKitClient()
`,
  }
}

/** The admin panel route, or null when the framework has no React route to put it in. */
export function adminRouteFile(
  framework: Framework,
  srcDir: string,
  clientFile: string,
): Scaffold | null {
  if (framework === 'tanstack-start') {
    const file = join(srcDir, 'routes', 'admin.tsx')
    return {
      file,
      content: `import { AdminPanel } from 'niway-admin-kit/admin'
import 'niway-admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '${importPath(file, clientFile)}'

export const Route = createFileRoute('/admin')({ component: Admin })

// Every request the panel makes is checked on the server: only a signed-in
// user with an admin role gets data back.
function Admin() {
  return <AdminPanel client={adminClient} branding={{ appName: 'Admin' }} locale="en" />
}
`,
    }
  }
  if (framework === 'next') {
    const file = join(srcDir, 'app', 'admin', 'page.tsx')
    return {
      file,
      content: `'use client'

import { AdminPanel } from 'niway-admin-kit/admin'
import 'niway-admin-kit/admin.css'
import { adminClient } from '${importPath(file, clientFile)}'

// Every request the panel makes is checked on the server: only a signed-in
// user with an admin role gets data back.
export default function AdminPage() {
  return <AdminPanel client={adminClient} branding={{ appName: 'Admin' }} locale="en" />
}
`,
    }
  }
  return null
}

/** An example page with `<WaitlistForm />`, or null when the framework has no React route. */
export function waitlistExampleFile(
  framework: Framework,
  srcDir: string,
  clientFile: string,
): Scaffold | null {
  if (framework === 'tanstack-start') {
    const file = join(srcDir, 'routes', 'waitlist.tsx')
    return {
      file,
      content: `import { AdminKitProvider, WaitlistForm } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '${importPath(file, clientFile)}'

export const Route = createFileRoute('/waitlist')({ component: Waitlist })

function Waitlist() {
  return (
    <section>
      <h1>Join the waitlist</h1>
      <AdminKitProvider client={adminClient} locale="en">
        <WaitlistForm source="website" />
      </AdminKitProvider>
    </section>
  )
}
`,
    }
  }
  if (framework === 'next') {
    const file = join(srcDir, 'app', 'waitlist', 'page.tsx')
    return {
      file,
      content: `'use client'

import { AdminKitProvider, WaitlistForm } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'
import { adminClient } from '${importPath(file, clientFile)}'

export default function WaitlistPage() {
  return (
    <section>
      <h1>Join the waitlist</h1>
      <AdminKitProvider client={adminClient} locale="en">
        <WaitlistForm source="website" />
      </AdminKitProvider>
    </section>
  )
}
`,
    }
  }
  return null
}

/** The component's module, and the name `convex.config.ts` imports it as. */
export const CONVEX_COMPONENT = { from: 'niway-admin-kit-convex/convex.config', name: 'adminKit' }

/** A `convex.config.ts` for an app that has none. */
export const convexConfigSource = `import { defineApp } from 'convex/server'
import ${CONVEX_COMPONENT.name} from '${CONVEX_COMPONENT.from}'

const app = defineApp()
app.use(${CONVEX_COMPONENT.name})

export default app
`

/**
 * `identity.ts`: the app's own users, and a token for the operator CLI. Printed,
 * never written: only the app knows how it signs people in and who is an admin.
 */
export const convexIdentitySnippet = `import { composeIdentity } from 'niway-admin-kit'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'
import { type ConvexKitCtx, convexIdentity } from 'niway-admin-kit-convex'
import type { ActionCtx } from './_generated/server'

type Ctx = ConvexKitCtx<ActionCtx>

// Adapt to your auth. \`role\` must be 'admin' only for the people who run the panel.
const people = convexIdentity<Ctx>({
  getUser: async (ctx) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return null
    return {
      id: user.subject,
      email: user.email ?? '',
      emailVerified: user.emailVerified === true,
      role: typeof user.role === 'string' ? user.role : null,
    }
  },
})

// The operator CLI signs in with ADMIN_KIT_TOKEN (32 characters or more).
// Read per request so \`convex codegen\`, initial deploy and \`vi.stubEnv\` in tests work.
const operator = convexIdentity<Ctx>({
  id: 'token',
  getUser: async (ctx) => {
    const token = process.env.ADMIN_KIT_TOKEN?.trim()
    if (!token) return null
    return tokenIdentity<Ctx>({
      tokens: [{ name: 'operator', token }],
      request: (c) => c.request,
    }).getUser(ctx)
  },
})

export const identity = composeIdentity<Ctx>([operator, people])
`

/** `http.ts` with every installed add-on. Printed, never written. */
export function convexHttpSnippet(addons: ConvexAddon[]): string {
  const imports = addons
    .map(({ definition }) => `import { ${definition.name} } from '${definition.from}'`)
    .join('\n')
  return `import { httpRouter } from 'convex/server'
import { roleAdminCheck } from 'niway-admin-kit'
${imports}
import {
  convexHost,
  createConvexComponentStore,
  mountConvexHttpRoutes,
} from 'niway-admin-kit-convex'
import { components } from './_generated/api'
import { httpAction } from './_generated/server'
import { identity } from './identity'

const host = convexHost({
  store: createConvexComponentStore(components.adminKit),
  identity,
  // Read per request: Convex evaluates http.ts at deploy/codegen time without env vars.
  secret: () => process.env.ADMIN_KIT_SECRET!, // 32 characters or more
})

const http = httpRouter()
mountConvexHttpRoutes(http, {
  addons: [
${addons.map(({ call }) => `    ${call},`).join('\n')}
  ],
  runtime: { identity: host, admin: roleAdminCheck(), request: host.request, logger: host.logger },
  httpAction,
})
export default http
`
}

export const convexPanelSnippet = `import { AdminPanel } from 'niway-admin-kit/admin'
import { createAdminKitClient } from 'niway-admin-kit/client'
import 'niway-admin-kit/admin.css'

// The routes set no CORS headers: proxy ${CONVEX_BASE_PATH}/* from your app to
// https://<deployment>.convex.site, so the panel calls its own origin.
const client = createAdminKitClient({ basePath: '${CONVEX_BASE_PATH}' })

export function Admin() {
  return <AdminPanel client={client} />
}
`
