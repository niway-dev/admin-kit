import { describe, expect, it } from 'vitest'
import { addPlugin, callsFunction, hasPluginCall, useComponent } from './edits'

const waitlist = { from: 'niway-admin-kit/waitlist', name: 'waitlist' }
const code = (result: ReturnType<typeof addPlugin>) => {
  if (!result.ok) throw new Error(result.reason)
  return result.code
}

describe('addPlugin', () => {
  it('appends to a multi-line plugins array, keeping the file style', () => {
    const source = `import { betterAuth } from 'better-auth'

export const auth = betterAuth({
  plugins: [
    admin(),
  ],
})
`
    expect(code(addPlugin(source, 'betterAuth', waitlist)))
      .toBe(`import { betterAuth } from 'better-auth'
import { waitlist } from 'niway-admin-kit/waitlist'

export const auth = betterAuth({
  plugins: [
    admin(),
    waitlist(),
  ],
})
`)
  })

  it('appends to a one-line array without touching anything else', () => {
    const source = `import { betterAuth } from "better-auth";
export const auth = betterAuth({ database: db, plugins: [admin()] });
`
    expect(code(addPlugin(source, 'betterAuth', waitlist)))
      .toBe(`import { betterAuth } from "better-auth";
import { waitlist } from "niway-admin-kit/waitlist";
export const auth = betterAuth({ database: db, plugins: [admin(), waitlist()] });
`)
  })

  it('creates the plugins property when there is none', () => {
    const source = `import { betterAuth } from 'better-auth'
export const auth = betterAuth({
  database: db,
})
`
    const out = code(addPlugin(source, 'betterAuth', waitlist))
    expect(out).toContain('  database: db,\n  plugins: [waitlist()],\n})')
  })

  it('finds the call inside a function, as in a createAuth() factory', () => {
    const source = `import { betterAuth } from 'better-auth'
export function createAuth() {
  return betterAuth({ plugins: [] })
}
`
    expect(code(addPlugin(source, 'betterAuth', waitlist))).toContain('plugins: [waitlist()]')
  })

  it('merges into an existing named import from the same module', () => {
    const source = `import { waitlistClient } from 'niway-admin-kit/client'
import { createAuthClient } from 'better-auth/react'
export const authClient = createAuthClient({ plugins: [waitlistClient()] })
`
    const out = code(
      addPlugin(source, 'createAuthClient', {
        from: 'niway-admin-kit/client',
        name: 'earlyAccessClient',
      }),
    )
    expect(out).toContain(
      "import { waitlistClient, earlyAccessClient } from 'niway-admin-kit/client'",
    )
    expect(out).toContain('plugins: [waitlistClient(), earlyAccessClient()]')
  })

  it('changes nothing the second time', () => {
    const source = `import { betterAuth } from 'better-auth'\nexport const auth = betterAuth({ plugins: [] })\n`
    const once = code(addPlugin(source, 'betterAuth', waitlist))
    const again = addPlugin(once, 'betterAuth', waitlist)
    expect(again).toEqual({ ok: true, code: once, changed: false })
  })

  it.each([
    ['no call', `export const x = 1\n`],
    [
      'options in a variable',
      `import { betterAuth } from 'better-auth'\nexport const auth = betterAuth(options)\n`,
    ],
    ['plugins in a variable', `export const auth = betterAuth({ plugins })\n`],
    ['spread plugins', `export const auth = betterAuth({ plugins: base })\n`],
    ['syntax error', `export const auth = betterAuth({\n`],
  ])('refuses to guess when the shape is unknown (%s)', (_, source) => {
    expect(addPlugin(source, 'betterAuth', waitlist).ok).toBe(false)
  })
})

describe('inspection', () => {
  const source = `export const auth = betterAuth({ plugins: [admin(), waitlist({ x: 1 })] })`

  it('reports whether a plugin is in the plugins array', () => {
    expect(hasPluginCall(source, 'betterAuth', 'waitlist')).toBe(true)
    expect(hasPluginCall(source, 'betterAuth', 'earlyAccess')).toBe(false)
    // A call elsewhere in the file is not a plugin of betterAuth.
    expect(hasPluginCall('waitlist(); betterAuth({ plugins: [] })', 'betterAuth', 'waitlist')).toBe(
      false,
    )
  })

  it('finds a call anywhere', () => {
    expect(callsFunction(source, 'admin')).toBe(true)
    expect(callsFunction(source, 'organization')).toBe(false)
  })
})

describe('a plugin kept in a variable', () => {
  const source = `import { earlyAccess } from 'niway-admin-kit/early-access'
import { betterAuth } from 'better-auth'

export const earlyAccessPlugin = earlyAccess({ features: ['beta'] })

export const auth = betterAuth({ plugins: [admin(), earlyAccessPlugin] })
`
  const spec = { from: 'niway-admin-kit/early-access', name: 'earlyAccess' }

  it('counts as installed for doctor', () => {
    expect(hasPluginCall(source, 'betterAuth', 'earlyAccess')).toBe(true)
    expect(
      hasPluginCall(source.replace('earlyAccess({', 'other({'), 'betterAuth', 'earlyAccess'),
    ).toBe(false)
  })

  it('is not added a second time by add', () => {
    expect(addPlugin(source, 'betterAuth', spec)).toEqual({
      ok: true,
      code: source,
      changed: false,
    })
  })
})

describe('useComponent', () => {
  const spec = { from: 'niway-admin-kit-convex/convex.config', name: 'adminKit' }
  const head = "import { defineApp } from 'convex/server'\n"

  it('registers after defineApp(), keeping the file style', () => {
    const source = `import { defineApp } from "convex/server";

const app = defineApp();

export default app;
`
    const result = useComponent(source, spec)
    expect(result).toEqual({
      ok: true,
      changed: true,
      code: `import { defineApp } from "convex/server";
import adminKit from "niway-admin-kit-convex/convex.config";

const app = defineApp();
app.use(adminKit);

export default app;
`,
    })
    expect(result.ok && useComponent(result.code, spec)).toMatchObject({ changed: false })
  })

  it('reuses an existing import, with or without .js', () => {
    const source = `${head}import kit from 'niway-admin-kit-convex/convex.config.js'

const app = defineApp()
app.use(kit)
export default app
`
    expect(useComponent(source, spec)).toEqual({ ok: true, code: source, changed: false })

    const unused = source.replace('app.use(kit)\n', '')
    const result = useComponent(unused, spec)
    expect(result.ok && result.code).toBe(source)
  })

  it('refuses what it does not understand', () => {
    for (const source of [
      `${head}export default defineApp()\n`,
      `${head}import adminKit from './mine'\nconst app = defineApp()\nexport default app\n`,
      `${head}const adminKit = 1\nconst app = defineApp()\n`,
      'const app = (\n',
    ]) {
      expect(useComponent(source, spec).ok, source).toBe(false)
    }
  })
})
