import { parseModule } from 'magicast'

// Code edits go through the parser, never through string splicing. When a
// file's shape is not one we understand, the edit says so (`ok: false`) and
// the caller prints manual instructions instead of guessing.

type Node = { type: string; [key: string]: unknown }

export type EditResult =
  | { ok: true; code: string; changed: boolean }
  | { ok: false; reason: string }

export type ImportSpec = {
  from: string
  name: string
  /** The expression inserted into `plugins`, when the plugin needs options. Defaults to `name()`. */
  call?: string
}

const SKIPPED_KEYS = new Set(['loc', 'start', 'end', 'original', 'tokens', 'comments', 'extra'])

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as Node).type === 'string'
}

function find(node: unknown, match: (node: Node) => boolean): Node | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match)
      if (found) return found
    }
    return null
  }
  if (!isNode(node)) return null
  if (match(node)) return node
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key)) continue
    const found = find(value, match)
    if (found) return found
  }
  return null
}

const isCallTo =
  (callee: string) =>
  (node: Node): boolean =>
    node.type === 'CallExpression' &&
    isNode(node.callee) &&
    node.callee.type === 'Identifier' &&
    node.callee.name === callee

function propertyNamed(object: Node, name: string): Node | null {
  const properties = object.properties as unknown[]
  for (const property of properties) {
    if (!isNode(property) || property.type !== 'ObjectProperty') continue
    const key = property.key
    if (isNode(key) && (key.name === name || key.value === name)) return property
  }
  return null
}

/** The `plugins` array of `factory({ plugins: [...] })`, or why there is none to edit. */
function pluginsArray(
  program: unknown,
  factory: string,
): { plugins: Node | null; options: Node } | string {
  const call = find(program, isCallTo(factory))
  if (!call) return `no ${factory}(...) call found`
  const [options] = call.arguments as unknown[]
  if (options === undefined) return `${factory}() has no options object`
  if (!isNode(options) || options.type !== 'ObjectExpression') {
    return `the options of ${factory}(...) are not an inline object`
  }
  const property = propertyNamed(options, 'plugins')
  if (!property) return { plugins: null, options }
  const value = property.value
  if (!isNode(value) || value.type !== 'ArrayExpression') {
    return `\`plugins\` in ${factory}(...) is not an inline array`
  }
  return { plugins: value, options }
}

/**
 * True when a `plugins` element is `callee(...)`, or an identifier bound to
 * `const x = callee(...)` in the file (the typed-export pattern:
 * `export const earlyAccessPlugin = earlyAccess({ features })`).
 */
function isPluginElement(program: unknown, element: unknown, callee: string): boolean {
  if (!isNode(element)) return false
  if (isCallTo(callee)(element)) return true
  if (element.type !== 'Identifier') return false
  return (
    find(
      program,
      (node) =>
        node.type === 'VariableDeclarator' &&
        isNode(node.id) &&
        node.id.name === element.name &&
        isNode(node.init) &&
        isCallTo(callee)(node.init),
    ) !== null
  )
}

/** True when `plugins` of `factory({...})` already contains a call to `callee`. */
export function hasPluginCall(source: string, factory: string, callee: string): boolean {
  try {
    const program = parseModule(source).$ast
    const found = pluginsArray(program, factory)
    if (typeof found === 'string' || !found.plugins) return false
    return (found.plugins.elements as unknown[]).some((element) =>
      isPluginElement(program, element, callee),
    )
  } catch {
    return false
  }
}

type Splice = { pos: number; text: string }

const num = (node: Node, key: 'start' | 'end'): number => node[key] as number

function lineIndent(source: string, pos: number): string {
  const lineStart = source.lastIndexOf('\n', pos - 1) + 1
  return /^[ \t]*/.exec(source.slice(lineStart))?.[0] ?? ''
}

/**
 * Appends `item` to a comma-separated list node (array elements or object
 * properties) by inserting text at the position the parser reports. The rest
 * of the file is untouched, so its formatting survives.
 */
function appendTo(source: string, container: Node, items: Node[], item: string): Splice {
  const open = num(container, 'start') + 1
  const last = items[items.length - 1]
  if (!last) {
    return {
      pos: open,
      text: container.type === 'ObjectExpression' ? ` ${item} ` : item,
    }
  }
  const multiline = source.slice(num(container, 'start'), num(container, 'end')).includes('\n')
  const trailing = /^\s*,/.exec(source.slice(num(last, 'end'), num(container, 'end')))
  if (!multiline) return { pos: num(last, 'end'), text: `, ${item}` }
  const indent = lineIndent(source, num(last, 'start'))
  return trailing
    ? {
        pos: num(last, 'end') + trailing[0].length,
        text: `\n${indent}${item},`,
      }
    : { pos: num(last, 'end'), text: `,\n${indent}${item}` }
}

/** The splice that makes `import { name } from 'from'` true, or null if it already is. */
function importSplice(
  source: string,
  program: Node,
  spec: ImportSpec,
  style: { quote: string; semi: string },
): Splice | null {
  const imports = (program.body as Node[]).filter((node) => node.type === 'ImportDeclaration')
  const same = imports.filter(
    (node) => (node.source as Node).value === spec.from && node.importKind !== 'type',
  )
  for (const declaration of same) {
    const specifiers = declaration.specifiers as Node[]
    if (
      specifiers.some(
        (s) => s.type === 'ImportSpecifier' && (s.imported as Node).name === spec.name,
      )
    ) {
      return null
    }
  }
  const named = same.find((node) =>
    (node.specifiers as Node[]).some((s) => s.type === 'ImportSpecifier'),
  )
  if (named) {
    const specifiers = (named.specifiers as Node[]).filter((s) => s.type === 'ImportSpecifier')
    const last = specifiers[specifiers.length - 1]!
    return { pos: num(last, 'end'), text: `, ${spec.name}` }
  }
  const line = `import { ${spec.name} } from ${style.quote}${spec.from}${style.quote}${style.semi}`
  const lastImport = imports[imports.length - 1]
  if (!lastImport) return { pos: 0, text: `${line}\n\n` }
  return { pos: num(lastImport, 'end'), text: `\n${line}` }
}

/**
 * Adds `callee()` to the `plugins` of `factory({...})` (`betterAuth` or
 * `createAuthClient`) and the import it needs. Running it twice changes
 * nothing the second time.
 */
export function addPlugin(source: string, factory: string, plugin: ImportSpec): EditResult {
  let program: Node
  try {
    program = parseModule(source).$ast as Node
  } catch (error) {
    return {
      ok: false,
      reason: `the file does not parse (${(error as Error).message})`,
    }
  }
  const found = pluginsArray(program, factory)
  if (typeof found === 'string') return { ok: false, reason: found }

  const call = plugin.call ?? `${plugin.name}()`
  const splices: Splice[] = []
  const present =
    found.plugins !== null &&
    (found.plugins.elements as unknown[]).some((element) =>
      isPluginElement(program, element, plugin.name),
    )
  if (!present) {
    if (found.plugins) {
      splices.push(appendTo(source, found.plugins, found.plugins.elements as Node[], call))
    } else {
      splices.push(
        appendTo(source, found.options, found.options.properties as Node[], `plugins: [${call}]`),
      )
    }
  }
  const style = detectStyle(source)
  const needsImport = importSplice(source, program, plugin, {
    quote: style.quote === 'single' ? "'" : '"',
    semi: style.useSemi ? ';' : '',
  })
  if (needsImport) splices.push(needsImport)
  if (splices.length === 0) return { ok: true, code: source, changed: false }

  let code = source
  for (const splice of splices.toSorted((a, b) => b.pos - a.pos)) {
    code = code.slice(0, splice.pos) + splice.text + code.slice(splice.pos)
  }
  return { ok: true, code, changed: true }
}

const isAppUse = (app: string, component?: string) => (statement: Node) => {
  if (statement.type !== 'ExpressionStatement') return false
  const call = statement.expression as Node
  if (call.type !== 'CallExpression') return false
  const callee = call.callee as Node
  if (callee.type !== 'MemberExpression') return false
  if ((callee.object as Node).name !== app || (callee.property as Node).name !== 'use') return false
  const [first] = call.arguments as Node[]
  return component === undefined || first?.name === component
}

/** True when a top-level statement binds `name` (an import, a variable or a function). */
const binds = (statement: Node, name: string): boolean => {
  const declaration =
    statement.type === 'ExportNamedDeclaration' && isNode(statement.declaration)
      ? statement.declaration
      : statement
  const declared =
    declaration.type === 'ImportDeclaration'
      ? (declaration.specifiers as Node[]).map((s) => s.local as Node)
      : declaration.type === 'VariableDeclaration'
        ? (declaration.declarations as Node[]).map((d) => d.id as Node)
        : [declaration.id as Node | undefined]
  return declared.some((id) => id?.name === name)
}

/**
 * Registers a Convex component in `convex.config.ts`: the default import of
 * `from` and `app.use(name)` on the `defineApp()` variable. A specifier with or
 * without `.js` counts as the same module. Running it twice changes nothing the
 * second time.
 */
export function useComponent(source: string, spec: { from: string; name: string }): EditResult {
  let program: Node
  try {
    program = parseModule(source).$ast as Node
  } catch (error) {
    return { ok: false, reason: `the file does not parse (${(error as Error).message})` }
  }
  const body = program.body as Node[]
  const declaration = body
    .flatMap((statement) =>
      statement.type === 'VariableDeclaration' ? (statement.declarations as Node[]) : [],
    )
    .find((d) => isNode(d.init) && isCallTo('defineApp')(d.init))
  const app = (declaration?.id as Node | undefined)?.name as string | undefined
  if (!app) return { ok: false, reason: 'no `const app = defineApp()` at the top level' }

  const imports = body.filter((node) => node.type === 'ImportDeclaration')
  const existing = imports
    .filter(
      (node) =>
        node.importKind !== 'type' &&
        String((node.source as Node).value).replace(/\.js$/, '') === spec.from,
    )
    .flatMap((node) => node.specifiers as Node[])
    .find((s) => s.type === 'ImportDefaultSpecifier')
  const name = existing ? ((existing.local as Node).name as string) : spec.name
  if (!existing && body.some((statement) => binds(statement, name))) {
    return { ok: false, reason: `\`${name}\` is already used for something else` }
  }
  if (existing && body.some(isAppUse(app, name))) {
    return { ok: true, code: source, changed: false }
  }

  const style = detectStyle(source)
  const quote = style.quote === 'single' ? "'" : '"'
  const semi = style.useSemi ? ';' : ''
  // After the last `app.use(...)`, or after `defineApp()` when there is none.
  const anchor =
    body.findLast(isAppUse(app)) ??
    body.find((statement) =>
      (statement.declarations as Node[] | undefined)?.includes(declaration!),
    )!
  const splices: Splice[] = [{ pos: num(anchor, 'end'), text: `\n${app}.use(${name})${semi}` }]
  if (!existing) {
    const line = `import ${name} from ${quote}${spec.from}${quote}${semi}`
    const lastImport = imports[imports.length - 1]
    splices.push(
      lastImport
        ? { pos: num(lastImport, 'end'), text: `\n${line}` }
        : { pos: 0, text: `${line}\n\n` },
    )
  }
  let code = source
  for (const splice of splices.toSorted((a, b) => b.pos - a.pos)) {
    code = code.slice(0, splice.pos) + splice.text + code.slice(splice.pos)
  }
  return { ok: true, code, changed: true }
}

/** Quote and semicolon style of the file, so an inserted line looks like its neighbours. */
export function detectStyle(source: string): {
  quote: 'single' | 'double'
  useSemi: boolean
} {
  const single = (source.match(/from '/g) ?? []).length
  const double = (source.match(/from "/g) ?? []).length
  const imports = source.match(/^import .*$/gm) ?? []
  const withSemi = imports.filter((line) => line.trimEnd().endsWith(';')).length
  return {
    quote: single >= double ? 'single' : 'double',
    useSemi: imports.length > 0 && withSemi > imports.length / 2,
  }
}

/** True when the module has a call to `callee(` anywhere (used by `doctor`). */
export function callsFunction(source: string, callee: string): boolean {
  try {
    return find(parseModule(source).$ast, isCallTo(callee)) !== null
  } catch {
    return new RegExp(`\\b${callee}\\s*\\(`).test(source)
  }
}
