#!/usr/bin/env node
import { run } from '@admin-kit/cli'

process.exitCode = run(process.argv.slice(2))
