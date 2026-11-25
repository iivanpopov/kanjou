/// <reference types="node" />

import {
  getConfig,
  KanjouAggregateBuildError,
  KanjouConfigError,
  KanjouLoadError,
  KanjouMessageError,
} from '@kanjou/generator'
import consola from 'consola'
import assert from 'node:assert/strict'
import { it } from 'node:test'

import { KanjouCliError } from './errors.ts'
import { formatCliErrorMessages, reportCliError } from './report.ts'

await it('Should format every leaf error from KanjouAggregateBuildError including nested aggregates', () => {
  const err1 = new KanjouMessageError('Invalid message "a" in "en.ts"', 'en.ts', 'a')
  const err2 = new KanjouMessageError('Invalid message "b" in "en.ts"', 'en.ts', 'b')
  const err3 = new KanjouLoadError('Failed to load "fr.ts"', '/proj/locales/fr.ts')
  const nested = new KanjouAggregateBuildError([err2, err3])
  const root = new KanjouAggregateBuildError([err1, nested])

  const messages = formatCliErrorMessages(root)
  assert.deepEqual(messages, [
    'Invalid message "a" in "en.ts"',
    'Invalid message "b" in "en.ts"',
    'Failed to load "fr.ts" (path: /proj/locales/fr.ts)',
  ])

  const emptyAggregate = new KanjouAggregateBuildError([], 'Aggregate fallback message')
  assert.deepEqual(formatCliErrorMessages(emptyAggregate), ['Aggregate fallback message'])
})

await it('Should include localesDir, tsconfigPath, and cause when formatting KanjouCliError and KanjouLoadError', () => {
  const cliErr = new KanjouCliError(
    'Base locale "en" not found',
    { localesDir: '/proj/src/locales', tsconfigPath: '/proj/tsconfig.json' },
    { cause: new Error('ENOENT: no such file or directory') },
  )
  const loadErr = new KanjouLoadError('Failed to load locale', '/proj/src/locales/en.ts', {
    cause: new Error('EACCES: permission denied'),
  })

  assert.deepEqual(formatCliErrorMessages(cliErr), [
    'Base locale "en" not found (localesDir: /proj/src/locales) (tsconfig: /proj/tsconfig.json) (cause: ENOENT: no such file or directory)',
  ])
  assert.deepEqual(formatCliErrorMessages(loadErr), [
    'Failed to load locale (path: /proj/src/locales/en.ts) (cause: EACCES: permission denied)',
  ])
})

await it('Should avoid duplicating context or ZodError payloads already present in error message', () => {
  const cliErr = new KanjouCliError(
    'Base locale "en" not found in "/proj/locales": ENOENT: missing',
    { localesDir: '/proj/locales' },
    { cause: new Error('ENOENT: missing') },
  )
  assert.deepEqual(formatCliErrorMessages(cliErr), [
    'Base locale "en" not found in "/proj/locales": ENOENT: missing',
  ])

  let realConfigErr: unknown
  try {
    getConfig({}, '/nonexistent-kanjou-config-check')
  } catch (err) {
    realConfigErr = err
  }
  assert.ok(realConfigErr instanceof KanjouConfigError)
  assert.ok(realConfigErr.cause instanceof Error)
  assert.deepEqual(formatCliErrorMessages(realConfigErr), [realConfigErr.message])
})

await it('Should log each formatted error via consola.error and set process.exitCode to 1 in reportCliError', () => {
  const logged: unknown[] = []
  const origError = consola.error
  const prevExitCode = process.exitCode
  consola.error = ((...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(' '))
  }) as typeof consola.error

  try {
    process.exitCode = 0
    const aggregate = new KanjouAggregateBuildError([
      new KanjouMessageError('Bad "x"', 'en.ts', 'x'),
      new KanjouMessageError('Bad "y"', 'fr.ts', 'y'),
    ])
    reportCliError(aggregate)
    assert.equal(process.exitCode, 1)
    assert.deepEqual(logged, ['Bad "x"', 'Bad "y"'])
  } finally {
    consola.error = origError
    process.exitCode = prevExitCode
  }
})
