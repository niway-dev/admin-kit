import { posix } from 'node:path'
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
    content: `import { createAdminKitClient } from '@niway/admin-kit/client'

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
      content: `import { AdminPanel } from '@niway/admin-kit/admin'
import '@niway/admin-kit/admin.css'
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

import { AdminPanel } from '@niway/admin-kit/admin'
import '@niway/admin-kit/admin.css'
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
      content: `import { AdminKitProvider, WaitlistForm } from '@niway/admin-kit/react'
import '@niway/admin-kit/admin.css'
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

import { AdminKitProvider, WaitlistForm } from '@niway/admin-kit/react'
import '@niway/admin-kit/admin.css'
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
