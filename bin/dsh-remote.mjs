#!/usr/bin/env node
// Runs the TypeScript source through Node's built-in type stripping (Node >= 22.18).
import { main } from '../src/cli.ts'

const code = await main(process.argv.slice(2))
process.exitCode = code
