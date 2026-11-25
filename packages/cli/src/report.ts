import { KanjouAggregateBuildError, KanjouLoadError } from '@kanjou/generator'
import consola from 'consola'

import { KanjouCliError } from './errors.ts'

function extractCauseMessage(cause: unknown): string | undefined {
  if (cause instanceof Error) return cause.message
  if (typeof cause === 'string' && cause.length > 0) return cause
  return undefined
}

function collectLeafErrors(err: unknown, out: unknown[]): void {
  if (err instanceof KanjouAggregateBuildError && err.errors.length > 0) {
    for (const child of err.errors) {
      collectLeafErrors(child, out)
    }
    return
  }
  out.push(err)
}

function formatLeafError(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err)
  }

  let message = err.message

  if (err instanceof KanjouCliError) {
    if (err.localesDir && !message.includes(err.localesDir)) {
      message += ` (localesDir: ${err.localesDir})`
    }
    if (err.tsconfigPath && !message.includes(err.tsconfigPath)) {
      message += ` (tsconfig: ${err.tsconfigPath})`
    }
    const causeMsg = extractCauseMessage(err.cause)
    if (causeMsg && !message.includes(causeMsg)) {
      message += ` (cause: ${causeMsg})`
    }
  } else if (err instanceof KanjouLoadError) {
    if (err.path && !message.includes(err.path)) {
      message += ` (path: ${err.path})`
    }
    const causeMsg = extractCauseMessage(err.cause)
    if (causeMsg && !message.includes(causeMsg)) {
      message += ` (cause: ${causeMsg})`
    }
  }

  return message
}

export function formatCliErrorMessages(err: unknown): string[] {
  const leaves: unknown[] = []
  collectLeafErrors(err, leaves)
  return leaves.map((leaf) => formatLeafError(leaf))
}

export function reportCliError(err: unknown): void {
  for (const message of formatCliErrorMessages(err)) {
    consola.error(message)
  }
  process.exitCode = 1
}
