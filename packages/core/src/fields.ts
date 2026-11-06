import * as z from 'zod'

/**
 * `additionalFields` is the backend's way to add typed columns to a kit model.
 * A field is declared once and drives everything: the generated schema, the
 * input validation, the hook payloads and the columns the panel lists.
 */
export type FieldType = 'string' | 'number' | 'boolean' | 'date' | readonly [string, ...string[]]

export type FieldReference = {
  /** The host model the field points to, e.g. `organization`. */
  model: string
  /** The referenced column. Defaults to `id`. */
  field?: string
  /**
   * Defaults to `set null` for an optional field (deleting the host row must not
   * delete the entry) and to `cascade` for a required one (a NOT NULL column
   * cannot be nulled). A required field with `set null` is rejected.
   */
  onDelete?: 'no action' | 'restrict' | 'cascade' | 'set null' | 'set default'
}

export type FieldDef<T extends FieldType = FieldType> = {
  type: T
  /** A required field must be present on `join`. Default: optional. */
  required?: boolean
  /** Shown as the column header in the panel. Defaults to the field name. */
  label?: string
  /** Points the field at a host model id, e.g. `{ model: 'organization' }`. */
  references?: FieldReference
}

export type AdditionalFields = Record<string, FieldDef>

type FieldValue<T extends FieldType> = T extends 'string'
  ? string
  : T extends 'number'
    ? number
    : T extends 'boolean'
      ? boolean
      : T extends 'date'
        ? Date
        : T extends readonly string[]
          ? T[number]
          : never

type Prettify<T> = { [K in keyof T]: T[K] } & {}

/** The TypeScript shape of the values declared by an `additionalFields` map. */
export type InferFields<F extends AdditionalFields> = Prettify<
  {
    [K in keyof F as F[K]['required'] extends true ? K : never]: FieldValue<F[K]['type']>
  } & {
    [K in keyof F as F[K]['required'] extends true ? never : K]?: FieldValue<F[K]['type']> | null
  }
>

/** Column attributes in the form Better Auth's schema expects. */
export type DbField = {
  type: 'string' | 'number' | 'boolean' | 'date' | string[]
  required: boolean
  input: true
  references?: { model: string; field: string; onDelete: NonNullable<FieldReference['onDelete']> }
}

export function toDbField(def: FieldDef): DbField {
  const field: DbField = {
    type: typeof def.type === 'string' ? def.type : [...def.type],
    required: def.required === true,
    input: true,
  }
  if (def.references) {
    const onDelete = def.references.onDelete ?? (def.required ? 'cascade' : 'set null')
    if (def.required && onDelete === 'set null') {
      throw new Error(
        `additionalFields reference to "${def.references.model}": a required field cannot use onDelete "set null" ` +
          `(the column is NOT NULL, so deleting the referenced row would fail). ` +
          `Use "cascade" or "restrict", or make the field optional.`,
      )
    }
    if (def.required && onDelete === 'set default') {
      throw new Error(
        `additionalFields reference to "${def.references.model}": "set default" needs a column default, which additionalFields cannot declare. ` +
          `Use "cascade" or "restrict".`,
      )
    }
    field.references = {
      model: def.references.model,
      field: def.references.field ?? 'id',
      onDelete,
    }
  }
  return field
}

/**
 * Fails fast when a model would hold two foreign keys to the same host model.
 * Better Auth's Prisma generator names the relation field after the target
 * model and writes no relation name, so two references collapse into one
 * invalid line (`user User? @relation(...) @relation(...)`). `taken` lists the
 * models the kit already references itself.
 */
export function assertDistinctReferences(fields: AdditionalFields, taken: readonly string[]) {
  const seen = new Set(taken)
  for (const [name, def] of Object.entries(fields)) {
    const model = def.references?.model
    if (!model) continue
    if (seen.has(model)) {
      throw new Error(
        `additionalFields.${name} references "${model}", which this model already references. ` +
          `Better Auth's Prisma generator cannot emit two relations to one model (it writes no relation name). ` +
          `Reference a different model, or store the id as a plain field without \`references\`.`,
      )
    }
    seen.add(model)
  }
}

const MAX_TEXT = 2000

export function fieldValidator(def: FieldDef): z.ZodType {
  let base: z.ZodType
  if (typeof def.type !== 'string') base = z.enum(def.type as [string, ...string[]])
  else if (def.type === 'string') base = z.string().trim().min(1).max(MAX_TEXT)
  else if (def.type === 'number') base = z.number()
  else if (def.type === 'boolean') base = z.boolean()
  else base = z.coerce.date()
  return def.required ? base : base.nullish()
}

/** The zod object that validates the `additionalFields` part of a request body. */
export function additionalFieldsValidator(fields: AdditionalFields) {
  const shape: Record<string, z.ZodType> = {}
  for (const [name, def] of Object.entries(fields)) shape[name] = fieldValidator(def)
  return z.object(shape).strict()
}

/** What the panel needs to render a column for a field, without any UI code. */
export type FieldDescriptor = {
  name: string
  label: string
  type: 'string' | 'number' | 'boolean' | 'date' | 'enum'
  required: boolean
  options?: string[]
}

export function describeFields(fields: AdditionalFields): FieldDescriptor[] {
  return Object.entries(fields).map(([name, def]) => {
    const isEnum = typeof def.type !== 'string'
    return {
      name,
      label: def.label ?? name,
      type: isEnum ? 'enum' : (def.type as 'string' | 'number' | 'boolean' | 'date'),
      required: def.required === true,
      ...(isEnum ? { options: [...def.type] } : {}),
    }
  })
}

/** Fails fast when an extra field would shadow a field the kit owns. */
export function assertNoReservedFields(fields: AdditionalFields, reserved: readonly string[]) {
  for (const name of Object.keys(fields)) {
    if (reserved.includes(name)) {
      throw new Error(`additionalFields.${name} collides with a field the kit owns`)
    }
  }
}

/**
 * The fields untrusted input may set. A field with `references` holds a host
 * model id (an organization, a team): the kit cannot check that the caller
 * owns that id, so public and user requests may not set it. Only the host's
 * own code (or an admin endpoint) writes it.
 */
export function untrustedInputFields(fields: AdditionalFields): AdditionalFields {
  return Object.fromEntries(Object.entries(fields).filter(([, def]) => !def.references))
}

/**
 * Validates the `additionalFields` part of an untrusted request body: the
 * fields `untrustedInputFields` allows, and a `400` for any reference field
 * that is sent anyway.
 */
export function untrustedFieldsShape(fields: AdditionalFields): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {
    ...additionalFieldsValidator(untrustedInputFields(fields)).shape,
  }
  for (const [name, def] of Object.entries(fields)) {
    if (def.references) {
      shape[name] = z
        .never({ error: `${name} references another record and cannot be set by this request` })
        .optional()
    }
  }
  return shape
}

/** Fails fast on a reference field that untrusted input would have to fill. */
export function assertNoRequiredReferences(fields: AdditionalFields, endpoint: string) {
  for (const [name, def] of Object.entries(fields)) {
    if (def.references && def.required) {
      throw new Error(
        `additionalFields.${name} is required but references ${def.references.model}: ${endpoint} cannot accept a reference from untrusted input, so it could never be filled`,
      )
    }
  }
}
