import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import type { Io } from './types'

export function createIo(overrides: Partial<Io> = {}): Io {
  const write = overrides.write ?? ((text: string) => console.log(text))
  return {
    cwd: process.cwd(),
    yes: false,
    write,
    writeError: (text) => console.error(text),
    env: process.env,
    apiFetch: (url, init) => fetch(url, init),
    async confirm(question) {
      if (!process.stdin.isTTY) {
        write(`${question} no (not a terminal; pass --yes to apply)`)
        return false
      }
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      try {
        const answer = await rl.question(`${question} [y/N] `)
        return /^y(es)?$/i.test(answer.trim())
      } finally {
        rl.close()
      }
    },
    exec(command, args, cwd) {
      return new Promise((resolve) => {
        const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
        let output = ''
        child.stdout.on('data', (chunk) => (output += String(chunk)))
        child.stderr.on('data', (chunk) => (output += String(chunk)))
        child.on('error', (error) => resolve({ code: 127, output: error.message }))
        child.on('close', (code) => resolve({ code: code ?? 1, output }))
      })
    },
    async fetch(url) {
      const response = await fetch(url, { redirect: 'manual' })
      return { status: response.status }
    },
    ...overrides,
  }
}
