// The few Bun APIs `up` uses. `@types/bun` would add Bun's globals to every
// file of a package that otherwise targets Node.
declare module 'bun:sqlite' {
  export class Database {
    constructor(filename: string)
    exec(sql: string): void
    query(sql: string): { get(): unknown }
    close(): void
  }
}
