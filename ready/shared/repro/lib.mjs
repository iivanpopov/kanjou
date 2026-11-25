// Shared runner for the per-chunk repro scripts.
//
// Contract: every case's `check()` must return normally only when the bug is
// actually present. Throwing (or returning false) means "did not reproduce".
// The runner executes each case `iterations` times (100 by default) and exits
// non-zero if any case fails in any iteration.
//
// Usage: node bugs/repro/<chunk>.mjs [--iterations 100] [--only BUG-x-y] [--list]

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const REPO = fileURLToPath(new URL('../../../', import.meta.url))
export const TMP_ROOT = '/tmp/opencode/bugs-repro'

export function repo(...parts) {
  return path.join(REPO, ...parts)
}

export function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed')
}

export function assertEqual(actual, expected, label = 'value') {
  if (!Object.is(actual, expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

/** Run `fn`, require it to throw, and return the thrown error. */
export function catchError(fn, label = 'call') {
  try {
    fn()
  } catch (err) {
    return err
  }
  throw new Error(`${label}: expected a throw, but it returned normally`)
}

let tmpCounter = 0
const createdDirs = new Set()
export function tmpdir(label = 'case') {
  mkdirSync(TMP_ROOT, { recursive: true })
  const dir = path.join(TMP_ROOT, `${label}-${process.pid}-${++tmpCounter}`)
  rmSync(dir, { recursive: true, force: true })
  const created = mkdtempSync(`${TMP_ROOT}/${label}-`)
  createdDirs.add(created)
  return created
}

export function cleanupTmp() {
  for (const dir of createdDirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
  createdDirs.clear()
  try {
    rmSync(TMP_ROOT, { recursive: false, force: true }) // remove only if empty
  } catch {}
}

/**
 * Evaluate the ESM text produced by compileMessages() in-process.
 * `runtime` is the core module namespace (or a subset with the same names).
 */
export function compileBundle(compileMessages, runtime, messages) {
  const code = compileMessages(messages)
  const match = code.match(/^import \{([^}]+)\} from '@kanjou\/core';\n/)
  const specs = match
    ? match[1].split(',').map((spec) => {
        const [exported, local] = spec.trim().split(/\s+as\s+/)
        return { exported, local: local ?? exported }
      })
    : []
  const body = (match ? code.slice(match[0].length) : code).replace(/^export default /m, 'return ')
  const fn = new Function(...specs.map((s) => s.local), body)
  return fn(...specs.map((s) => runtime[s.exported]))
}

function parseArgs(argv) {
  const out = { iterations: 100, only: null, list: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--iterations' || arg === '-n') out.iterations = Number(argv[++i])
    else if (arg.startsWith('--iterations=')) out.iterations = Number(arg.split('=')[1])
    else if (arg === '--only') out.only = argv[++i]
    else if (arg.startsWith('--only=')) out.only = arg.split('=')[1]
    else if (arg === '--list') out.list = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  if (!Number.isInteger(out.iterations) || out.iterations < 1) throw new Error('--iterations must be a positive integer')
  return out
}

export async function run(cases) {
  const args = parseArgs(process.argv.slice(2))
  const selected = args.only ? cases.filter((c) => c.id === args.only) : cases
  if (args.list) {
    for (const c of selected) console.log(c.id, '—', c.title)
    return
  }
  if (selected.length === 0) {
    console.error(`no case matched ${args.only}`)
    process.exitCode = 2
    return
  }

  const failures = new Map()
  const skipped = selected.filter((c) => c.skip)
  const runnable = selected.filter((c) => !c.skip)
  const started = Date.now()
  for (let iteration = 1; iteration <= args.iterations; iteration++) {
    for (const c of runnable) {
      if (failures.has(c.id)) continue
      try {
        const result = await c.check()
        if (result === false) throw new Error('check() returned false')
      } catch (err) {
        failures.set(c.id, { iteration, err })
      }
    }
  }

  let failed = 0
  for (const c of selected) {
    if (c.skip) {
      console.log(`ENV   ${c.id}  — ${c.skip}`)
      continue
    }
    const failure = failures.get(c.id)
    if (failure) {
      failed++
      const err = failure.err
      const where = err && err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n    ') : String(err)
      console.log(`FAIL  ${c.id}  (iteration ${failure.iteration}/${args.iterations})\n    ${where}`)
    } else {
      console.log(`PASS  ${c.id}  ${args.iterations}/${args.iterations}`)
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(2)
  const passed = runnable.length - failed
  console.log(
    `\n${passed}/${runnable.length} cases reproduced ${args.iterations}/${args.iterations} times in ${seconds}s` +
      (skipped.length ? ` (${skipped.length} environment-gated)` : ''),
  )
  if (failed > 0) process.exitCode = 1
}

export function cleanupOnExit() {
  process.on('exit', () => {
    try {
      cleanupTmp()
    } catch {}
  })
}
