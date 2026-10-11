#!/usr/bin/env node
import { run } from '@admin-kit/cli'

process.exitCode = await run(process.argv.slice(2))
