// The early-access add-on without its Better Auth plugin: the host-neutral definition,
// model and service. A host on another stack (Hono, Drizzle) imports this, so
// Better Auth never loads.
export * from './definition'
export * from './model'
export * from './service'
